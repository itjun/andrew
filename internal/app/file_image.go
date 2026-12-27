package app

import (
	"encoding/base64"
	"fmt"
	"net/http"
	"path"
	"strings"
)

const maxImagePreviewBytes = 20 * 1024 * 1024

var imageMimeByExt = map[string]string{
	".png":  "image/png",
	".jpg":  "image/jpeg",
	".jpeg": "image/jpeg",
	".gif":  "image/gif",
	".webp": "image/webp",
	".bmp":  "image/bmp",
	".ico":  "image/x-icon",
	".avif": "image/avif",
}

// ImagePreview 图片预览结果：DataURL 可直接作为 <img src>。
type ImagePreview struct {
	Path    string `json:"path"`
	Name    string `json:"name"`
	Mime    string `json:"mime"`
	DataURL string `json:"dataUrl"`
	Size    int    `json:"size"`
}

// ReadFileImage 读取远程图片，供文件管理预览抽屉显示。
func (s *Files) ReadFileImage(host, file, connectionID string) (ImagePreview, error) {
	sc, err := s.openTarget(host, connectionID)
	if err != nil {
		return ImagePreview{}, err
	}
	defer sc.Close()
	raw, name, err := readRemoteFileBytes(sc, file, maxImagePreviewBytes+1)
	if err != nil {
		return ImagePreview{}, err
	}
	return buildImagePreview(file, name, raw)
}

// ReadLocalFileImage 读取本机图片，供 XFPT 左栏预览。
func (s *Files) ReadLocalFileImage(file string) (ImagePreview, error) {
	raw, name, err := readLocalFileBytes(file, maxImagePreviewBytes+1)
	if err != nil {
		return ImagePreview{}, err
	}
	return buildImagePreview(file, name, raw)
}

func buildImagePreview(file, name string, raw []byte) (ImagePreview, error) {
	if len(raw) > maxImagePreviewBytes {
		return ImagePreview{}, fmt.Errorf("图片超过 %dMB，不预览", maxImagePreviewBytes/1024/1024)
	}
	mime := imageMimeByExt[strings.ToLower(path.Ext(name))]
	if detected := http.DetectContentType(raw); strings.HasPrefix(detected, "image/") {
		mime = detected
	}
	if mime == "" {
		return ImagePreview{}, fmt.Errorf("不是图片文件")
	}
	return ImagePreview{
		Path:    file,
		Name:    name,
		Mime:    mime,
		DataURL: "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(raw),
		Size:    len(raw),
	}, nil
}
