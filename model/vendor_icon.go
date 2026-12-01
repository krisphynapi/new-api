package model

import "errors"

// 供应商自定义图标（spec 193）。
//
// 原实现把 PNG 落在容器本地目录 /data/vendor-icons，导致生产容器与测试容器
// 各自持有一份文件：哪个容器上传的，只有那个容器能显示。
// 现在改为存数据库（同一个 DB 就共享同一份图标），容器本地目录只在读取时
// 作为兼容旧数据的回退来源。
type VendorIcon struct {
	// Name 32 位随机 hex，同时也是对外 URL 的一部分。
	Name string `json:"name" gorm:"primaryKey;type:varchar(64)"`
	// Data 重编码后的 PNG 字节（不写死列类型，交给 GORM 按方言映射）。
	Data []byte `json:"-"`
	// UpdatedAt 用于生成 ETag。
	UpdatedAt int64 `json:"updated_at" gorm:"bigint;autoUpdateTime:false"`
}

func (VendorIcon) TableName() string {
	return "vendor_icons"
}

// ErrVendorIconNoDatabase 数据库未初始化（单元测试 / 极端启动失败）。
var ErrVendorIconNoDatabase = errors.New("vendor icon: database not initialized")

// SaveVendorIcon 写入（或覆盖）一张图标。
func SaveVendorIcon(name string, data []byte, updatedAt int64) error {
	if DB == nil {
		return ErrVendorIconNoDatabase
	}
	icon := VendorIcon{Name: name, Data: data, UpdatedAt: updatedAt}
	return DB.Save(&icon).Error
}

// GetVendorIcon 读取图标字节；不存在时返回 (nil, false)。
func GetVendorIcon(name string) ([]byte, int64, bool) {
	if DB == nil {
		return nil, 0, false
	}
	var icon VendorIcon
	if err := DB.Where("name = ?", name).First(&icon).Error; err != nil {
		return nil, 0, false
	}
	if len(icon.Data) == 0 {
		return nil, 0, false
	}
	return icon.Data, icon.UpdatedAt, true
}
