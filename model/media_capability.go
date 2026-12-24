package model

import (
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
)

// MediaKind is a media surface the playground and the media task page share.
// A model is offered for a kind only when some enabled channel can actually
// serve that kind, rather than when its name happens to look like media.
type MediaKind string

const (
	MediaKindImage MediaKind = "image"
	MediaKindAudio MediaKind = "audio"
	MediaKindVideo MediaKind = "video"
)

// GroupMediaModels returns the models of group that at least one enabled
// channel can actually serve for the requested media kind. Selection is by
// capability, so a chat model never appears in the image picker and a video
// model without a media word in its name still does.
func GroupMediaModels(group string, kind MediaKind) []string {
	if group == "" {
		return []string{}
	}
	models := GetGroupEnabledModels(group)
	kept := make([]string, 0, len(models))
	for _, name := range models {
		if GroupServesMediaKind(group, name, kind) {
			kept = append(kept, name)
		}
	}
	return kept
}

// GroupServesMediaKind reports whether any enabled channel of group serves
// modelName for kind.
func GroupServesMediaKind(group, modelName string, kind MediaKind) bool {
	if !common.MemoryCacheEnabled {
		return groupServesMediaKindFromDB(group, modelName, kind)
	}
	for _, channel := range GetChannelsByGroupAndModel(group, modelName) {
		if ChannelServesMediaKind(channel, modelName, kind) {
			return true
		}
	}
	return false
}

// groupServesMediaKindFromDB is the cache-free fallback used before the channel
// cache is built or in tests that configure only the database. Candidate
// channels come from the ability row, because channels store a comma-separated
// group list that an equality query would miss.
func groupServesMediaKindFromDB(group, modelName string, kind MediaKind) bool {
	var channelIDs []int
	if err := DB.Table("abilities").
		Where(commonGroupCol+" = ? AND model = ? AND enabled = ?", group, modelName, true).
		Pluck("channel_id", &channelIDs).Error; err != nil || len(channelIDs) == 0 {
		return false
	}
	var channels []Channel
	if err := DB.Where("id IN ? AND status = ?", channelIDs, common.ChannelStatusEnabled).Find(&channels).Error; err != nil {
		return false
	}
	for i := range channels {
		if ChannelServesMediaKind(&channels[i], modelName, kind) {
			return true
		}
	}
	return false
}

// ChannelServesMediaKind reports whether ch serves kind for modelName.
//
// Two structural signals are used:
//   - the task plugins the channel runs, whose host protocols own /v1/videos
//     and /v1/images/*;
//   - the model→endpoint list, which comes from the channel type, the plugin's
//     relay routes and the channel's endpoint settings.
//
// Model names are deliberately not inspected: MiniMax-H3, doubao-seedance-*
// and gemini-omni-* carry no media word yet are video models, while
// gpt-image-* and agnes-image-* are image models.
func ChannelServesMediaKind(ch *Channel, modelName string, kind MediaKind) bool {
	if ch == nil || strings.TrimSpace(modelName) == "" {
		return false
	}
	name := strings.TrimSpace(modelName)
	wanted := mediaProtocol(kind)
	if wanted == "" {
		return false
	}
	for _, plugin := range channelTaskPlugins(ch) {
		if !slices.Contains(plugin.Meta.Models, name) {
			continue
		}
		if slices.ContainsFunc(plugin.Meta.Protocols, func(claim jsplugin.ProtocolClaim) bool {
			return claim.Name == wanted
		}) {
			return true
		}
	}
	endpoint := mediaEndpoint(kind)
	if endpoint == "" {
		return false
	}
	return slices.Contains(GetModelSupportEndpointTypes(name), endpoint)
}

// mediaProtocol is the host protocol that answers kind, or "" when the host
// has no protocol for it (audio).
func mediaProtocol(kind MediaKind) string {
	switch kind {
	case MediaKindImage:
		return jsplugin.ProtocolOpenAIImage
	case MediaKindVideo:
		return "openai_video"
	default:
		return ""
	}
}

// mediaEndpoint is the endpoint type that answers kind, or "" for audio.
func mediaEndpoint(kind MediaKind) constant.EndpointType {
	switch kind {
	case MediaKindImage:
		return constant.EndpointTypeImageGeneration
	case MediaKindVideo:
		return constant.EndpointTypeOpenAIVideo
	default:
		return ""
	}
}

// channelTaskPlugins lists the task plugins a channel may run: its explicit
// bindings on a type-61 channel, or the plugins claiming its legacy type.
func channelTaskPlugins(ch *Channel) []*jsplugin.LoadedPlugin {
	generation := jsplugin.DefaultRegistry.Generation()
	if generation == nil {
		return nil
	}
	plugins := make([]*jsplugin.LoadedPlugin, 0, 2)
	if ch.Type == constant.ChannelTypeTaskPlugin {
		for _, key := range ch.GetSetting().TaskPluginBindings() {
			if plugin, ok := generation.Get(key); ok && plugin.Meta.HasTaskPart() {
				plugins = append(plugins, plugin)
			}
		}
		return plugins
	}
	for _, plugin := range generation.PluginsByChannelType(ch.Type) {
		if plugin.Meta.HasTaskPart() {
			plugins = append(plugins, plugin)
		}
	}
	return plugins
}
