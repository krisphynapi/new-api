/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
/** 排行榜设置表单的字段名（与 rankingsSchema 的键保持一致）。 */
export type RankingsFormValues = {
  modelsEnabled: boolean
  vendorsEnabled: boolean
  pulseEnabled: boolean
  hotUsersEnabled: boolean
  sponsorsEnabled: boolean
}

export const RANKINGS_OPTION_KEYS: Record<keyof RankingsFormValues, string> = {
  modelsEnabled: 'console_setting.rankings_models_enabled',
  vendorsEnabled: 'console_setting.rankings_vendors_enabled',
  pulseEnabled: 'console_setting.rankings_pulse_enabled',
  hotUsersEnabled: 'console_setting.rankings_hot_users_enabled',
  sponsorsEnabled: 'console_setting.rankings_sponsors_enabled',
}
