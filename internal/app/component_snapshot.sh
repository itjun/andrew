# 通过 SSH 直接读取瞬时状态，不落盘。$@ 只含 Agent 已识别的 Go PID。
# exec 保留 shell PID，只跳过本次采集器，其他同名进程照常列出。
jps_pids=
jps_bin=$(command -v jps)
if [ -z "$jps_bin" ] && [ -n "$JAVA_HOME" ] && [ -x "$JAVA_HOME/bin/jps" ]; then
    jps_bin=$JAVA_HOME/bin/jps
fi
if [ -z "$jps_bin" ]; then
    echo JPS_MISSING
elif output=$(timeout 4 sh -c 'echo "$$"; exec "$1" -l' -- "$jps_bin" 2>/dev/null); then
    jvms=$(printf '%s\n' "$output" | awk '
        NR == 1 {self = $1; next}
        $1 ~ /^[0-9]+$/ && $1 != self {print "JPS", $0}
    ')
    printf '%s\n' "$jvms"
    jps_pids=$(printf '%s\n' "$jvms" | awk 'NF {printf "%s ", $2}')
else
    echo JPS_ERROR
fi
export LC_ALL=C
if IFS= read -r boot 2>/dev/null < /proc/sys/kernel/random/boot_id; then printf 'BOOT %s\n' "$boot"; fi
now=$(date +%s) || exit 1
printf 'TIME %s\n' "$now"
rows=$(ps -eww -o pid=,ppid=,user:32=,pcpu=,rss=,etimes=,comm=) || exit 1
# 不连接休眠的 docker.socket，避免探测唤起 Docker 服务。
container_pids=
if printf '%s\n' "$rows" | awk '$7=="dockerd"{found=1} END{exit !found}'; then
    if containers=$(docker ps -a --no-trunc --format '{{.ID}}|{{.Names}}|{{.Image}}|{{.State}}|{{.Ports}}|{{.Status}}' 2>/dev/null); then
        echo DOCKER_UP
        printf '%s\n' "$containers" | awk 'NF {print "CONTAINER", $0}'
        # 只查询运行中容器的主 PID，不读取环境变量等容器配置。
        ids=$(printf '%s\n' "$containers" | awk -F'|' '$4=="running" && $1 ~ /^[a-f0-9]+$/ {print $1}')
        if [ -n "$ids" ]; then
            container_pids=$(printf '%s\n' "$ids" | xargs -n 64 docker inspect --type container --format '{{.State.Pid}}' 2>/dev/null | paste -sd' ' -)
        fi
    else
        echo DOCKER_ERROR
    fi
fi
printf '%s\n' "$rows" | awk -v ids=" $* $container_pids $jps_pids" '
{
  p=$1
  print "PARENT", p, $2
  if ($7 ~ /^(java|bun|bun-debug|node|nodejs|npm|python[0-9.]*|redis-server|mysqld|beam.smp|screen|SCREEN|PM2|dockerd)$/ || index(ids, " " p " "))
    print "PROC", p, $2, $3, $4, $5, $6, $7
}' | while read -r tag pid rest; do
    if [ "$tag" = PARENT ]; then printf 'PARENT %s %s\n' "$pid" "$rest"; continue; fi
    base=/proc/$pid
    IFS= read -r stat 2>/dev/null < "$base/stat" || continue
    # stat 的 comm 中可以有空格和括号。
    tailstat=${stat##*) }
    set -- $tailstat
    [ "$1" != Z ] || continue
    # 保留带空格的路径及参数边界，排除其他进程的完整命令行。
    args=$(tr '\000\n\r' '\037  ' 2>/dev/null < "$base/cmdline")
    printf 'PROC %s %s %s %s\n' "$pid" "${20}" "$rest" "$args"
    # 只在主机上筛出 JVM 的应用名，其他环境变量不传回客户端。
    case " $jps_pids" in
        *" $pid "*)
            spring=$(grep -azm1 '^SPRING_APPLICATION_NAME=' "$base/environ" 2>/dev/null | tr '\000\n\r' '   ')
            [ -z "$spring" ] || printf 'SPRING_NAME %s %s\n' "$pid" "${spring#*=}"
            profiles=$(grep -azm1 '^SPRING_PROFILES_ACTIVE=' "$base/environ" 2>/dev/null | tr '\000\n\r' '   ')
            [ -z "$profiles" ] || printf 'SPRING_PROFILES %s %s\n' "$pid" "${profiles#*=}"
            # 热路径只返回文件指纹。JAR 及外部配置由客户端缓存未命中时按需读取。
            if [ -z "$spring" ]; then
                (
                    cd "$base/cwd" || exit
                    entry=$(printf '%s\n' "$jvms" | awk -v p="$pid" '$2==p {sub(/^JPS [0-9]+ /,""); print; exit}')
                    set --
                    case "$entry" in *.[jJ][aA][rR]) set -- "$entry";; esac
                    for f in application*.* config/application*.* config/*/application*.*; do
                        case "$f" in
                            *.properties|*.yml|*.yaml) [ ! -f "$f" ] || set -- "$@" "$f" ;;
                        esac
                    done
                    [ "$#" -eq 0 ] || stat -Lc "JAVA_FILE $pid %f|%s|%d:%i:%y:%z|%n" -- "$@"
                ) 2>/dev/null
            fi
            ;;
    esac
    while IFS= read -r cg; do printf 'GROUP %s %s\n' "$pid" "$cg"; done 2>/dev/null < "$base/cgroup"
    cwd=$(readlink "$base/cwd" 2>/dev/null) && printf 'CWD %s %s\n' "$pid" "$cwd"
done
if ports=$(ss -Hltnp 2>/dev/null); then
    printf '%s\n' "$ports" | awk 'NF {print "PORT", $0}'
else
    echo NO_PORTS
fi
if command -v systemctl >/dev/null; then
    systemctl list-units --type=service --state=failed --no-pager --no-legend --plain 2>/dev/null | awk 'NF {print "FAILED", $1}'
fi
echo DONE
