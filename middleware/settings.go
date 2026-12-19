package middleware

import (
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/gin-gonic/gin"
)

// CanAccessSettings intersects section authorization, non-delegable boundaries
// and the PAT's own scopes. Root sessions remain superusers; scoped root tokens
// remain limited to their token grant.
func CanAccessSettings(c *gin.Context, access authz.SettingsAccess) bool {
	role := c.GetInt("role")
	if role < common.RoleAdminUser || (access.RootOnly && role < common.RoleRootUser) {
		return false
	}
	if access.Permission.Resource != "" && !authz.Can(c.GetInt("id"), role, access.Permission) {
		return false
	}
	if access.ExtraPermission.Resource != "" && !authz.Can(c.GetInt("id"), role, access.ExtraPermission) {
		return false
	}
	if c.GetInt("access_token_id") == 0 || c.GetBool("access_token_legacy") {
		return true
	}
	scopes := c.GetStringSlice("access_token_scopes")
	if !service.AccessTokenScopeGranted(scopes, service.AccessTokenScopeOf(access.Permission)) {
		// Existing root automation can retain its broad option scope. An admin
		// cannot use that legacy scope in place of a section's token scope.
		if role < common.RoleRootUser || !service.AccessTokenScopeGranted(scopes, "option:"+access.Permission.Action) {
			return false
		}
	}
	return access.ExtraPermission.Resource == "" || service.AccessTokenScopeGranted(scopes, service.AccessTokenScopeOf(access.ExtraPermission))
}

// RequireSettingsRoute is used only on dedicated settings routes. The PAT
// route declaration delegates to this middleware, which checks every required
// permission, including combinations such as billing write + pricing write.
func RequireSettingsRoute() gin.HandlerFunc {
	return func(c *gin.Context) {
		access := authz.SettingsRouteAccess(c.Request.Method, c.FullPath())
		if access.Permission.Resource != "" && CanAccessSettings(c, access) {
			c.Next()
			return
		}
		abortWithWebMessage(c, http.StatusForbidden, "", common.NewMessage("Unauthorized, insufficient privileges"))
	}
}

// RequireSettingsOptions admits a section reader/writer to the generic API.
// The handler still checks the actual option key and filters derived values.
func RequireSettingsOptions(action string) gin.HandlerFunc {
	return func(c *gin.Context) {
		for _, permission := range authz.SettingsReadPermissions() {
			permission.Action = action
			access := authz.SettingsAccess{Permission: permission, RootOnly: permission.Resource == authz.ResourceSettingsAuth || permission.Resource == authz.ResourceSettingsSecurity}
			if CanAccessSettings(c, access) {
				c.Next()
				return
			}
		}
		abortWithWebMessage(c, http.StatusForbidden, "", common.NewMessage("Unauthorized, insufficient privileges"))
	}
}
