package authz

const (
	ResourceSettingsSite       = "settings_site"
	ResourceSettingsContent    = "settings_content"
	ResourceSettingsPolicy     = "settings_policy"
	ResourceSettingsSupport    = "settings_support"
	ResourceSettingsModels     = "settings_models"
	ResourceSettingsBilling    = "settings_billing"
	ResourceSettingsOperations = "settings_operations"
	ResourceSettingsAuth       = "settings_auth"
	ResourceSettingsSecurity   = "settings_security"
)

var (
	SettingsSiteRead        = Permission{ResourceSettingsSite, ActionRead}
	SettingsSiteWrite       = Permission{ResourceSettingsSite, ActionWrite}
	SettingsContentRead     = Permission{ResourceSettingsContent, ActionRead}
	SettingsContentWrite    = Permission{ResourceSettingsContent, ActionWrite}
	SettingsPolicyRead      = Permission{ResourceSettingsPolicy, ActionRead}
	SettingsPolicyWrite     = Permission{ResourceSettingsPolicy, ActionWrite}
	SettingsSupportRead     = Permission{ResourceSettingsSupport, ActionRead}
	SettingsSupportWrite    = Permission{ResourceSettingsSupport, ActionWrite}
	SettingsModelsRead      = Permission{ResourceSettingsModels, ActionRead}
	SettingsModelsWrite     = Permission{ResourceSettingsModels, ActionWrite}
	SettingsBillingRead     = Permission{ResourceSettingsBilling, ActionRead}
	SettingsBillingWrite    = Permission{ResourceSettingsBilling, ActionWrite}
	SettingsOperationsRead  = Permission{ResourceSettingsOperations, ActionRead}
	SettingsOperationsWrite = Permission{ResourceSettingsOperations, ActionWrite}
	SettingsAuthRead        = Permission{ResourceSettingsAuth, ActionRead}
	SettingsAuthWrite       = Permission{ResourceSettingsAuth, ActionWrite}
	SettingsSecurityRead    = Permission{ResourceSettingsSecurity, ActionRead}
	SettingsSecurityWrite   = Permission{ResourceSettingsSecurity, ActionWrite}
)

// SettingsReadPermissions lists settings sections. Sensitive sections retain a
// separate root-only boundary even when their catalog permissions are granted.
func SettingsReadPermissions() []Permission {
	return []Permission{SettingsSiteRead, SettingsContentRead, SettingsPolicyRead, SettingsSupportRead, SettingsModelsRead, SettingsBillingRead, SettingsOperationsRead, SettingsAuthRead, SettingsSecurityRead}
}

func init() {
	for _, section := range []struct{ resource, label, read, write string }{
		{ResourceSettingsSite, "Settings: site", "View site settings", "Edit site settings"},
		{ResourceSettingsContent, "Settings: content", "View content settings", "Edit content settings"},
		{ResourceSettingsPolicy, "Settings: request policies", "View request policy settings", "Edit request policy settings"},
		{ResourceSettingsSupport, "Settings: support", "View support settings", "Edit support settings"},
		{ResourceSettingsModels, "Settings: models", "View model settings", "Edit model settings"},
		{ResourceSettingsBilling, "Settings: billing", "View billing settings", "Edit billing settings"},
		{ResourceSettingsOperations, "Settings: operations", "View operations settings", "Edit operations settings"},
	} {
		RegisterResource(ResourceDefinition{Resource: section.resource, LabelKey: section.label, Actions: []ActionDefinition{
			{Action: ActionRead, LabelKey: section.read, DescriptionKey: section.read},
			{Action: ActionWrite, LabelKey: section.write, DescriptionKey: section.write},
		}})
	}
}
