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
package model

import (
	"math"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// 返还型模型：负倍率/负单价应被定价写入校验接受。
func TestValidateModelPricingAcceptsNegativeValues(t *testing.T) {
	name := "rebate-model"
	values := PricingValues{
		"ModelRatio": -0.1,
		"ModelPrice": -0.01,
	}
	previous := PricingValues{}

	err := validateModelPricing(name, values, previous)
	require.NoError(t, err, "负倍率/负单价应被视为合法的返还型定价")
}

func TestValidateModelPricingStillRejectsNaNAndInf(t *testing.T) {
	previous := PricingValues{}
	for name, value := range map[string]float64{
		"ModelRatio": math.NaN(),
		"ModelPrice": math.Inf(1),
	} {
		err := validateModelPricing("m", PricingValues{name: value}, previous)
		assert.Error(t, err, name)
	}
}

func TestValidateModelPricingRejectsOutOfRange(t *testing.T) {
	previous := PricingValues{}
	err := validateModelPricing("m", PricingValues{"ModelRatio": math.MaxInt32 * 2.0}, previous)
	assert.Error(t, err)
}
