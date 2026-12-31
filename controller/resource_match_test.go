/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
package controller

import (
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
)

func newResourceMatchGinContext(userId, role int) *gin.Context {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Set("id", userId)
	c.Set("role", role)
	return c
}

func TestResourceMatchViewerRole(t *testing.T) {
	row := &model.ResourceMatch{UserId: 7}

	role, ok := resourceMatchViewerRole(newResourceMatchGinContext(7, common.RoleCommonUser), row)
	assert.True(t, ok)
	assert.Equal(t, model.ResourceMatchAuthorUser, role)

	_, ok = resourceMatchViewerRole(newResourceMatchGinContext(8, common.RoleCommonUser), row)
	assert.False(t, ok, "other users must not read someone else's conversation")

	role, ok = resourceMatchViewerRole(newResourceMatchGinContext(1, common.RoleAdminUser), row)
	assert.True(t, ok)
	assert.Equal(t, model.ResourceMatchAuthorAdmin, role)

	role, ok = resourceMatchViewerRole(newResourceMatchGinContext(7, common.RoleAdminUser), row)
	assert.True(t, ok)
	assert.Equal(t, model.ResourceMatchAuthorAdmin, role, "admins always act as admins in the thread")
}
