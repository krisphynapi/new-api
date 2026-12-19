package router

import (
	"github.com/QuantumNous/new-api/controller"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/gin-gonic/gin"
)

func registerUpstreamRoutes(apiRouter *gin.RouterGroup) {
	monitorRoute := apiRouter.Group("/upstream")
	monitorRoute.Use(middleware.AdminAuth(), middleware.RootAuth())
	monitorRoute.GET("/dashboard", controller.GetUpstreamDashboard)
	monitorRoute.POST("/sync", middleware.CriticalRateLimit(), controller.SyncAllUpstreamAccounts)
	monitorRoute.POST("/login-config", middleware.CriticalRateLimit(), controller.GetUpstreamLoginConfig)

	upstreamRoute := apiRouter.Group("/upstream/accounts")
	upstreamRoute.Use(middleware.AdminAuth(), middleware.RootAuth())

	upstreamRoute.GET("", controller.ListUpstreamAccounts)
	upstreamRoute.POST("", middleware.CriticalRateLimit(), controller.CreateUpstreamAccount)
	upstreamRoute.GET("/:id", controller.GetUpstreamAccount)
	upstreamRoute.PUT("/:id", middleware.CriticalRateLimit(), controller.UpdateUpstreamAccount)
	upstreamRoute.DELETE("/:id", controller.DeleteUpstreamAccount)

	upstreamRoute.GET("/:id/profile", controller.GetUpstreamProfile)
	upstreamRoute.GET("/:id/keys", controller.ListUpstreamKeys)
	upstreamRoute.POST("/:id/keys", middleware.CriticalRateLimit(), controller.CreateUpstreamKey)
	upstreamRoute.PUT("/:id/keys/:keyId", middleware.CriticalRateLimit(), controller.UpdateUpstreamKey)
	upstreamRoute.DELETE("/:id/keys/:keyId", controller.DeleteUpstreamKey)
	upstreamRoute.GET("/:id/groups", controller.GetUpstreamGroups)
	upstreamRoute.GET("/:id/models", controller.GetUpstreamModels)
	upstreamRoute.GET("/:id/usage", controller.GetUpstreamUsage)
	upstreamRoute.GET("/:id/logs", controller.GetUpstreamLogs)
	upstreamRoute.GET("/:id/model-changes", controller.GetUpstreamModelChanges)
	upstreamRoute.POST("/:id/model-changes/check", middleware.CriticalRateLimit(), controller.CheckUpstreamModelChanges)
	upstreamRoute.POST("/:id/password", middleware.CriticalRateLimit(), controller.ChangeUpstreamPassword)
}
