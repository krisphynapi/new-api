package middleware

import (
	"context"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/gin-gonic/gin"
)

func RequestId() func(c *gin.Context) {
	return func(c *gin.Context) {
		id := common.NewRequestId()
		c.Set(common.RequestIdKey, id)
		ctx := context.WithValue(c.Request.Context(), common.RequestIdKey, id)
		c.Request = c.Request.WithContext(ctx)
		c.Header(common.RequestIdKey, id)
		c.Header(common.NodeTraceHeader, common.NodeTraceID)
		clientRequestID := strings.TrimSpace(c.GetHeader(common.ClientRequestIDHeader))
		if len(clientRequestID) > 64 {
			clientRequestID = ""
		}
		for _, char := range clientRequestID {
			if (char < 'a' || char > 'z') && (char < 'A' || char > 'Z') &&
				(char < '0' || char > '9') && char != '-' && char != '_' {
				clientRequestID = ""
				break
			}
		}
		if clientRequestID != "" {
			c.Set(common.ClientRequestIDKey, clientRequestID)
			c.Header(common.ClientRequestIDHeader, clientRequestID)
		}
		c.Next()
	}
}
