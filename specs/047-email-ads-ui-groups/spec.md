# spec 047 —— 邮件设置/模板 + 广告布局与交互 + 管理页 UI + 分组同步

> 状态：进行中（老板：「算了都你自己干吧」→ 主智能体统一完成）
> 基线：`/projects/new-api` @ `krisphyn`，HEAD `a9c17fa91`
> 验证：S2 `test` 容器（3013）；生产 `new-official` **不动**

## 任务分组

### A 组：邮件设置修复 + 验证码测试 + HTML 模板
| # | 需求 |
|---|---|
| A1 | 合并重复的「保存 SMTP 设置」按钮（中英文各一个） |
| A2 | 新增管理员「邮箱测试」按钮：输入邮箱 → 模拟发送验证码邮件 |
| A3 | 提供 HTML 邮件正文模板（样式贴合项目、覆盖多场景、可实测、变量有注释） |

### B 组：广告投放布局 + 内容渲染 + 卡片交互
| # | 需求 |
|---|---|
| B1 | 钱包页面不投广告 |
| B2 | 其他页面广告不挤压控件（密钥页等，可放底部） |
| B3 | **HTML 默认不渲染，只展示标题**；Markdown/纯文本正常渲染 |
| B4 | 卡片点击可展开变大显示图片；收起时展示第一张小图 |
| B5 | 投放规则在提交表单里说明清楚 |

### C 组：广告管理页 7 项 UI
| # | 需求 |
|---|---|
| C1 | 投递管理页底部「总浏览量（近N天）」图表没画出来 |
| C2 | 审核预览 HTML 等内容显示不出来 |
| C3 | 标签库/广告位配置/广告定价面板默认折叠 |
| C4 | 广告定价卡去掉右侧描述文字（标题被挤成两行） |
| C5 | 广告位配置改大卡片（名称显示不全） |
| C6 | 广告位配置的「说明信息」可编辑 |
| C7 | 筛选顺序改为：全部、待审核、已拒绝、已下架 |

### D 组：分组声明 + 定价分组同步
| # | 需求 | ★ 已定位根因 |
|---|---|---|
| D1 | 海外模型声明显示不正确（勾了 3 个却显示「全部分组」） | 声明卡调 `getUserUsableGroups()` 拿的是**用户全部可用分组**，不是 `overseas_groups` 列表 |
| D2 | pricing 筛选残留已删分组（如 SVIP） | `GetGroups`/`GetUserGroups` 遍历 `ratio_setting.GetGroupRatioCopy()`（= `GroupRatio` option）。**删除分组时没清 GroupRatio**，DB 里残留 9 个 key（free/workbuddy/sensenova/consume/bigmodel(official)/workbuddy(unlimited)/volcengine(official)(limited)/zcode/zcode(unlimited)），而 users 表实际只有 default/svip/vip |

### E 组：原始首页布局 HTML（已完成）
- `homepage-layout.html`：内置默认首页的高保真静态还原 + 超详细变量注释
