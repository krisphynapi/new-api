package authz

import "slices"

// ActionDefinition describes a single action exposed by a resource. DefaultRoles
// lists the role keys that receive this action as part of their baseline grants.
type ActionDefinition struct {
	Action         string `json:"action"`
	LabelKey       string `json:"label_key"`
	DescriptionKey string `json:"description_key"`
	// Economic 标记「此权限能凭空产生或改变额度/资产」。前端授权页据此显示
	// 醒目警示；spec 339 的经济权限全集见 EconomicGrantPermissions()。
	Economic     bool     `json:"economic"`
	DefaultRoles []string `json:"-"`
}

// ResourceDefinition describes a resource and the actions it exposes.
type ResourceDefinition struct {
	Resource string             `json:"resource"`
	LabelKey string             `json:"label_key"`
	Actions  []ActionDefinition `json:"actions"`
}

var registry []ResourceDefinition

// RegisterResource adds a resource definition to the permission registry.
func RegisterResource(resource ResourceDefinition) {
	registry = append(registry, resource)
}

// Catalog returns a copy of the registered resource definitions, with the
// economic-grant flag filled in from the central economic permission set.
// Keeping the flag derived (instead of hand-written on each action) means a
// newly added asset-granting permission cannot silently miss the warning.
func Catalog() []ResourceDefinition {
	economic := map[Permission]bool{}
	for _, p := range EconomicGrantPermissions() {
		economic[p] = true
	}
	result := make([]ResourceDefinition, 0, len(registry))
	for _, resource := range registry {
		actions := append([]ActionDefinition(nil), resource.Actions...)
		for i := range actions {
			actions[i].Economic = economic[Permission{
				Resource: resource.Resource,
				Action:   actions[i].Action,
			}]
		}
		result = append(result, ResourceDefinition{
			Resource: resource.Resource,
			LabelKey: resource.LabelKey,
			Actions:  actions,
		})
	}
	return result
}

// AllPermissions returns every registered permission.
func AllPermissions() []Permission {
	permissions := make([]Permission, 0)
	for _, resource := range registry {
		for _, action := range resource.Actions {
			permissions = append(permissions, Permission{
				Resource: resource.Resource,
				Action:   action.Action,
			})
		}
	}
	return permissions
}

// PermissionsForRole returns the permissions whose DefaultRoles include roleKey.
func PermissionsForRole(roleKey string) []Permission {
	permissions := make([]Permission, 0)
	for _, resource := range registry {
		for _, action := range resource.Actions {
			if actionHasRole(action, roleKey) {
				permissions = append(permissions, Permission{
					Resource: resource.Resource,
					Action:   action.Action,
				})
			}
		}
	}
	return permissions
}

func actionHasRole(action ActionDefinition, roleKey string) bool {
	return slices.Contains(action.DefaultRoles, roleKey)
}

func isKnownResource(resource string) bool {
	for _, known := range registry {
		if known.Resource == resource {
			return true
		}
	}
	return false
}

func catalogActions(resource string) []ActionDefinition {
	for _, known := range registry {
		if known.Resource == resource {
			return known.Actions
		}
	}
	return nil
}

func isKnownPermission(permission Permission) bool {
	for _, resource := range registry {
		if resource.Resource != permission.Resource {
			continue
		}
		for _, action := range resource.Actions {
			if action.Action == permission.Action {
				return true
			}
		}
	}
	return false
}
