package perfmetrics

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// TestClassifyModelTypeCoversVideo 锁定视频模型分类（spec 181）。
// 此前视频模型全部被判成 chat，导致视频处理页按 video 过滤时永远返回空列表。
func TestClassifyModelTypeCoversVideo(t *testing.T) {
	for _, name := range []string{
		"agnes-video-2.5-flash",
		"sora-2",
		"veo-3.1",
		"kling-v2",
		"vidu-2",
		"hailuo-02",
	} {
		assert.Equal(t, "video", ClassifyModelType(name), name)
	}
}

// TestClassifyModelTypeKeepsOtherKinds 保证新增 video 不影响既有分类。
func TestClassifyModelTypeKeepsOtherKinds(t *testing.T) {
	assert.Equal(t, "image", ClassifyModelType("gpt-image-1"))
	assert.Equal(t, "image", ClassifyModelType("agnes-image-2.5-flash"))
	assert.Equal(t, "audio", ClassifyModelType("doubao-tts"))
	assert.Equal(t, "audio", ClassifyModelType("kokoro-voice"))
	assert.Equal(t, "other", ClassifyModelType("bge-m3"))
	assert.Equal(t, "chat", ClassifyModelType("gpt-6-sol"))
	assert.Equal(t, "chat", ClassifyModelType("glm-5.2"))
}
