package system_setting

var ServerAddress = "http://localhost:3000"
var TaskPublicAddress = ""
var WorkerUrl = ""
var WorkerValidKey = ""
var WorkerAllowHttpImageRequestEnabled = false

func EnableWorker() bool {
	return WorkerUrl != ""
}

// SiteKind 站点形态（spec 273）：free = 公益站，commercial = 商业站。
// 两个站共用同一份源码，靠这个值在界面上标明身份、并作为部分默认行为的依据。
var SiteKind = "free"
