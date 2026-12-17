package javaproc

import (
	"archive/zip"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
)

func writeJar(t *testing.T, file string, configs map[string]string) {
	t.Helper()
	f, err := os.Create(file)
	if err != nil {
		t.Fatal(err)
	}
	z := zip.NewWriter(f)
	for name, data := range configs {
		w, err := z.Create("BOOT-INF/classes/" + name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = w.Write([]byte(data)); err != nil {
			t.Fatal(err)
		}
	}
	if err = z.Close(); err != nil {
		t.Fatal(err)
	}
	if err = f.Close(); err != nil {
		t.Fatal(err)
	}
}

func TestJarApplicationIdentity(t *testing.T) {
	r := Resolver{Cache: &Cache{}, Open: func(name string) (File, error) { return os.Open(name) }}
	for _, unit := range []string{"demo@8121.service", "demo@8122.service"} {
		dir := t.TempDir()
		writeJar(t, filepath.Join(dir, "app.jar"), map[string]string{"application.properties": "spring.application.name=demo\n"})
		name, key, err := r.Identity(Process{Entry: "app.jar", Cwd: dir, Cgroup: unit}, func() []Source { return LocalSources("app.jar", dir) })
		if err != nil {
			t.Fatal(err)
		}
		if name != "demo" || key != "spring:demo" {
			t.Errorf("%s: %q %q", unit, name, key)
		}
	}
}

func TestConfigPriorityAndReuse(t *testing.T) {
	dir := t.TempDir()
	jar := filepath.Join(dir, "app.jar")
	writeJar(t, jar, map[string]string{
		"application.properties":        "spring.application.name=base\nspring.profiles.active=test",
		"application-test.yml":          "spring:\n  application:\n    name: test-app\n",
		"application-prod.yaml":         "spring.application.name: prod-app",
		"nested/application.properties": "spring.application.name=ignored",
	})
	opens := map[string]int{}
	r := Resolver{Cache: &Cache{}, Scope: "host", Open: func(n string) (File, error) { opens[n]++; return os.Open(n) }}
	p := Process{Entry: "app.jar", Cwd: dir}
	check := func(want string) {
		t.Helper()
		name, key, err := r.Identity(p, func() []Source { return LocalSources(p.Entry, p.Cwd) })
		if err != nil || name != want || key != "spring:"+want {
			t.Fatal(name, key, err, want)
		}
	}
	check("test-app")
	p.EnvProfiles = "prod"
	check("prod-app")
	p.Args = []string{"-Dspring.profiles.active=test"}
	check("test-app")
	p.Args = append(p.Args, "--spring.profiles.active=test,prod")
	check("prod-app")
	config := filepath.Join(dir, "config")
	if err := os.Mkdir(config, 0700); err != nil {
		t.Fatal(err)
	}
	external := filepath.Join(config, "application.yml")
	write := func(n, data string) {
		t.Helper()
		if err := os.WriteFile(n, []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write(external, "application:\n  product:\n    name: unrelated\n")
	check("prod-app")
	write(external, "spring.application.name: external\n---\nspring.config.activate.on-profile: prod\nspring.application.name: activated\n")
	check("activated")
	override := filepath.Join(config, "application-prod.properties")
	write(override, "spring.application.name : override\n")
	check("override")
	check("override")
	if opens[jar] != 1 || opens[external] != 2 || opens[override] != 1 {
		t.Fatal(opens)
	}
	p.EnvName = "env"
	check("env")
	p.Args = append(p.Args, "-Dspring.application.name=system")
	check("system")
	p.Args = append(p.Args, "--spring.application.name=cli")
	check("cli")
	p.Args = nil
	p.EnvName = ""
	for _, f := range []string{external, override} {
		if err := os.Remove(f); err != nil {
			t.Fatal(err)
		}
	}
	check("prod-app")
	r.Scope = "other-host"
	check("prod-app")
	if opens[jar] != 2 {
		t.Fatal(opens)
	}
	writeJar(t, jar, map[string]string{"application.properties": "spring.application.name=release"})
	check("release")
	if opens[jar] != 3 {
		t.Fatal(opens)
	}
}

func TestConfigNegativeCacheAndFallback(t *testing.T) {
	dir := t.TempDir()
	opens := 0
	r := Resolver{Cache: &Cache{}, Open: func(n string) (File, error) { opens++; return os.Open(n) }}
	p := Process{Entry: "tools.jar", Cwd: dir}
	writeJar(t, filepath.Join(dir, p.Entry), map[string]string{"application.yaml": "spring.application.name: ${DYNAMIC_NAME}", "application-other.properties": "spring.application.name=other"})
	for range 3 {
		name, key, err := r.Identity(p, func() []Source { return LocalSources(p.Entry, p.Cwd) })
		if err != nil || name != "tools.jar" || key != "entry:"+filepath.Join(dir, p.Entry) {
			t.Fatal(name, key, err)
		}
	}
	if opens != 1 {
		t.Fatal(opens)
	}
	p.Entry = "org.example.Main"
	name, key, err := r.Identity(p, func() []Source { return LocalSources(p.Entry, p.Cwd) })
	if err != nil || name != p.Entry || key != "entry:"+p.Entry {
		t.Fatal(name, key, err)
	}
}

func TestConcurrentConfigLoad(t *testing.T) {
	dir := t.TempDir()
	writeJar(t, filepath.Join(dir, "app.jar"), map[string]string{"application.properties": "spring.application.name=base"})
	var opens atomic.Int32
	r := Resolver{Cache: &Cache{}, Open: func(n string) (File, error) { opens.Add(1); return os.Open(n) }}
	var wg sync.WaitGroup
	for range 16 {
		wg.Go(func() {
			name, _, err := r.Identity(Process{Entry: "app.jar", Cwd: dir}, func() []Source { return LocalSources("app.jar", dir) })
			if name != "base" || err != nil {
				t.Error(name, err)
			}
		})
	}
	wg.Wait()
	if opens.Load() != 1 {
		t.Fatal(opens.Load())
	}
}
