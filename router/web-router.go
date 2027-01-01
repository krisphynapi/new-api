package router

import (
	"embed"
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/controller"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-contrib/gzip"
	"github.com/gin-gonic/gin"
)

// WebAssets holds the embedded dashboard frontend assets.
type WebAssets struct {
	BuildFS   embed.FS
	IndexPage []byte
}

// Keep this document underneath the existing refresh-cookie path. A pasted
// browser URL can then get a real 404 without widening the cookie's scope.
const conversationTracePagePath = "/api/user/auth/q7m4z9k2v8x6r3np"

func SetWebRouter(router *gin.Engine, assets WebAssets, pluginDispatcher gin.HandlerFunc) {
	page := router.Group("", middleware.RouteTag("web"), middleware.DisableCache(), middleware.GlobalAPIRateLimit())
	page.Match([]string{http.MethodGet, http.MethodHead}, conversationTracePagePath, func(c *gin.Context) {
		raw, err := c.Cookie(service.RefreshCookieName)
		if err != nil {
			c.Status(http.StatusNotFound)
			return
		}
		user, err := service.ValidateLoginPageSession(raw)
		if err != nil || user.Role != common.RoleRootUser {
			c.Status(http.StatusNotFound)
			return
		}
		c.Header("X-Robots-Tag", "noindex, nofollow")
		if c.Request.Method == http.MethodHead {
			c.Header("Content-Type", "text/html; charset=utf-8")
			c.Status(http.StatusOK)
			return
		}
		c.Data(http.StatusOK, "text/html; charset=utf-8", assets.IndexPage)
	})

	frontendFS := common.EmbedFolder(assets.BuildFS, "web/dist")
	compress := gzip.Gzip(gzip.DefaultCompression)

	router.NoRoute(
		pluginDispatcher,
		middleware.RouteTag("web"),
		func(c *gin.Context) {
			// ServeFrontendFiles sends build files already compressed.
			if !frontendFS.Exists("/", c.Request.URL.Path) {
				compress(c)
			}
		},
		middleware.AccessTokenAudit(),
		middleware.GlobalWebRateLimit(frontendFS),
		middleware.Cache(),
		middleware.ServeFrontendFiles(frontendFS),
		func(c *gin.Context) {
			uri := c.Request.RequestURI
			// 旧 qqbind 页面入口 /bind 与 /bind/ 已下线；浏览器访问统一送到自助绑定页
			// （安全设置里的「账号绑定 → QQ」），不再回 SPA 首页或管理员 /users。
			// 只对 GET/HEAD 跳转：机器人若误把非 GET 请求打到根路径，应拿到 JSON 404。
			if (c.Request.Method == http.MethodGet || c.Request.Method == http.MethodHead) &&
				(uri == "/bind" || uri == "/bind/") {
				c.Redirect(http.StatusFound, "/security")
				return
			}
			// /bind/* 是机器人绑定接口的旧入口，未匹配到路由时必须回 JSON 404，
			// 不能落到下面的 SPA 兜底把整页 index.html 当接口结果返回给机器人。
			if strings.HasPrefix(uri, "/v1") ||
				strings.HasPrefix(uri, "/api") ||
				strings.HasPrefix(uri, "/assets") ||
				uri == "/bind" ||
				strings.HasPrefix(uri, "/bind/") {
				controller.RelayNotFound(c)
				return
			}
			// Build assets live under /static and the bundled public media
			// under /market-assets. A missing file must be a real 404: an
			// HTML shell served with 200 would be parsed as a chunk and get
			// cached as a build asset.
			if reqPath := c.Request.URL.Path; strings.HasPrefix(reqPath, "/static/") ||
				strings.HasPrefix(reqPath, "/market-assets/") {
				c.Header("Cache-Control", "no-store")
				c.Status(http.StatusNotFound)
				return
			}
			if c.Request.URL.Path == "/conversation-traces" || c.Request.URL.Path == "/conversation-traces/" {
				c.Header("Cache-Control", "no-store")
				c.Status(http.StatusNotFound)
				return
			}
			c.Header("Cache-Control", "no-cache")
			c.Data(http.StatusOK, "text/html; charset=utf-8", assets.IndexPage)
		},
	)
}
