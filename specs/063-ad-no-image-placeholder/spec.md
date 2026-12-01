# spec 063 · 广告没有图片时不保留占位（直接缩起来）

## 一、老板反馈

> 「**广告占位**：概况页面上有一些广告，如果原本就没有图片，就不用给它保留位置，
> 可以直接缩起来。」

## 二、根因

`web/src/features/ads/components/ad-slot.tsx` 的 `CardAd`（概况页 `overview` 用的形态）：

```tsx
{first ? (
  <img className='bg-muted size-16 shrink-0 rounded-md object-cover' … />
) : (
  <div className='bg-muted size-16 shrink-0 rounded-md' />   // ← 无图时渲染 64×64 灰块
)}
```

没有图片也会渲染一个 **64×64 的灰块**占位 —— 卡片左侧永远空着一块，视觉上像"图裂了/图没加载"。

对照：`CompactAd` / `BannerAd` / `AdCard`（`ad-card.tsx` 的 `AdImageGallery`）/
`AdDetailDialog` 都已经是「有图才渲染」，**只有 `CardAd` 这一处漏了**。

线上实测（当时 `overview` 位只有 id 83 `GcmodAi`，markdown、无图）→ 必然命中该占位。

## 三、修法

1. **无图 → `null`**（不渲染占位块）。父容器是 `flex items-center gap-3`，
   去掉唯一的前置子元素后文字区（`min-w-0 flex-1`）自然占满整行，卡片随之收窄。
2. **顺手加 `onError`**：图片加载失败时隐藏自己。
   这与老板同一轮反馈的「图标裂开」是同一类观感问题 —— 广告图若指向失效地址，
   不该出现浏览器默认的裂图图标。三处小图（CardAd 64px / CompactAd 16px / BannerAd 40px）统一处理。

> 注：`AdImageGallery` / `AdDetailDialog` 的大图本就是「有图才渲染」，
> 本次不扩大范围去改它们。

## 四、改动清单

| 文件 | 改动 |
|---|---|
| `web/src/features/ads/components/ad-slot.tsx` | `CardAd` 无图不渲染占位；三处 `<img>` 加 `onError` 隐藏 |
| `web/src/features/ads/components/__tests__/ad-slot-no-image.test.tsx` | 组件测试：无图广告渲染后**不存在** `size-16` 占位元素，且标题可见 |

## 五、验证

1. `vitest run` 组件测试通过（真实渲染 `AdSlot`，mock 广告接口返回无图广告）
2. `tsgo -b` + `rsbuild build` 通过
3. 构建产物里 `size-16 shrink-0 rounded-md`（无 `object-cover` 后缀的那个纯占位）消失
4. 部署后老板肉眼确认卡片是否收窄
