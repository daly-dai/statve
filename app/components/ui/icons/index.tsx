// ============================================================
// app/components/ui/icons —— 图标**唯一**的家（C63，规则见 AGENTS.md 11.10）
// ============================================================
// 为什么有这一个文件（2026-11-18 实测）：收编前 `app/` 下有 13 个内联 `<svg>`
// 散在 8 个文件里，**6 种网格 × 9 种线宽** —— 每个单独看都没错，并排放在同一条
// 工具栏上就"不齐"。收进这里之后只有一套规格，「放哪」和「怎么画」都只有一条路。
//
// 规格（改这里 = 全站图标一起改）：
//   · 24 × 24 网格（**网格只表达坐标系，不表达大小** —— 大小看 `size`）
//   · fill="none" · stroke="currentColor" · stroke-width = ICON_STROKE
//   · 圆角端点 / 圆角连接
//   · `aria-hidden="true"`：图标**不进无障碍树**，语义由外层按钮的 `aria-label` 承载
//
// 路径来源：lucide-static **v1.75.0**（`npm pack lucide-static@1.75.0` 解包后逐文件抄的，
// 没有装依赖）。许可 ISC：
//   Copyright (c) 2021 Lucide Contributors
//   以下路径逐字来自该包，**不要为了"排版好看"重排 d 属性**（重排容易改错数字）。
//
// 例外（不进本文件，理由写在各自的文件里）：
//   · `app/components/context-meter` 的圆环 —— 数据可视化，不是图标
//   · `app/components/nameplate` 的 `PenMark` —— 品牌 logo，属"身份"不属"操作符"
// ============================================================

import type { CSSProperties } from "react";

/** 所有图标的线宽。改这一处 = 全站描边图标一起变（2026-12-14 拍板 1.75） */
const ICON_STROKE = 1.75;

export type IconProps = {
  /** 渲染尺寸（px）。**不传 = 24**；调用点按自己原来的像素值传，别改观感 */
  size?: number;
  /** 给外层样式用（颜色由 `currentColor` 继承，这里只放布局类） */
  className?: string;
  style?: CSSProperties;
};

/** 所有描边图标共用的外壳 —— 规格只在这里写一次 */
function StrokeIcon({
  size = 24,
  className,
  style,
  children,
}: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={ICON_STROKE}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      style={style}
    >
      {children}
    </svg>
  );
}

export function AlertTriangleIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </StrokeIcon>
  );
}

export function PencilIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
      <path d="m15 5 4 4" />
    </StrokeIcon>
  );
}

export function ChevronRightIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="m9 18 6-6-6-6" />
    </StrokeIcon>
  );
}

export function ChevronDownIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="m6 9 6 6 6-6" />
    </StrokeIcon>
  );
}

export function FolderIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
    </StrokeIcon>
  );
}

/** 文件（lucide-static v1.75.0 `file.svg`）—— @ 面板的候选行用 */
export function FileIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" />
      <path d="M14 2v5a1 1 0 0 0 1 1h5" />
    </StrokeIcon>
  );
}

export function FolderPlusIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M12 10v6" />
      <path d="M9 13h6" />
      <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
    </StrokeIcon>
  );
}

export function CopyIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
      <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
    </StrokeIcon>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M20 6 9 17l-5-5" />
    </StrokeIcon>
  );
}

/** ui/message 的成功态：lucide `circle-check`，v1.75.0 路径原样抄自 `icons/circle-check.svg` */
export function CircleCheckIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <circle cx="12" cy="12" r="10" />
      <path d="m16 9-5.5 5.5L8 12" />
    </StrokeIcon>
  );
}

/** ui/message 的失败态：lucide `circle-x`，v1.75.0 路径原样抄自 `icons/circle-x.svg` */
export function CircleXIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <circle cx="12" cy="12" r="10" />
      <path d="m15 9-6 6" />
      <path d="m9 9 6 6" />
    </StrokeIcon>
  );
}

/** 删除模型：lucide `trash-2`，v1.75.0 路径原样抄自 `icons/trash-2.svg` */
export function TrashIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M10 11v6" />
      <path d="M14 11v6" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M3 6h18" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </StrokeIcon>
  );
}

/** ui/message 的普通信息态：lucide `info`，v1.75.0 路径原样抄自 `icons/info.svg` */
export function InfoIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 16v-4" />
      <path d="M12 8h.01" />
    </StrokeIcon>
  );
}

/** ui/message 的加载态：lucide `loader-circle`，v1.75.0 路径原样抄自 `icons/loader-circle.svg` */
export function LoaderCircleIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M21 12a9 9 0 1 1-6.219-8.56" />
    </StrokeIcon>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M5 12h14" />
      <path d="M12 5v14" />
    </StrokeIcon>
  );
}

export function ArrowUpIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="m5 12 7-7 7 7" />
      <path d="M12 19V5" />
    </StrokeIcon>
  );
}

// ---- 过程行首的类别标记（2026-12-14 扩进 C63：原来是「读 / 搜 / 写 / 令 / 取 / 问 / 计 / 技 / ·」九个汉字）

export function BookOpenIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M12 5v16" />
      <path d="M20.001 19A2 2 0 0022 17V5a2 2 0 00-1.999-2L16 3.002A5 5 0 0012 5a5 5 0 00-4-2H4a2 2 0 00-2 2v12a2 2 0 001.999 2H8a5 5 0 014 2 5 5 0 014-2z" />
    </StrokeIcon>
  );
}

export function SearchIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="m21 21-4.34-4.34" />
      <circle cx="11" cy="11" r="8" />
    </StrokeIcon>
  );
}

export function FilePenIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M12.659 22H18a2 2 0 0 0 2-2V8a2.4 2.4 0 0 0-.706-1.706l-3.588-3.588A2.4 2.4 0 0 0 14 2H6a2 2 0 0 0-2 2v9.34" />
      <path d="M14 2v5a1 1 0 0 0 1 1h5" />
      <path d="M10.378 12.622a1 1 0 0 1 3 3.003L8.36 20.637a2 2 0 0 1-.854.506l-2.867.837a.5.5 0 0 1-.62-.62l.836-2.869a2 2 0 0 1 .506-.853z" />
    </StrokeIcon>
  );
}

export function TerminalIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M12 19h8" />
      <path d="m4 17 6-6-6-6" />
    </StrokeIcon>
  );
}

export function GlobeIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
      <path d="M2 12h20" />
    </StrokeIcon>
  );
}

export function MessageCircleQuestionIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719" />
      <path d="M9 9.5a3 2.5 0 016 0c0 2-2 2-3 3.5" />
      <path d="M12 17h.01" />
    </StrokeIcon>
  );
}

export function ListChecksIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M13 5h8" />
      <path d="M13 12h8" />
      <path d="M13 19h8" />
      <path d="m3 17 2 2 4-4" />
      <path d="m3 7 2 2 4-4" />
    </StrokeIcon>
  );
}

export function SparklesIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z" />
      <path d="M20 2v4" />
      <path d="M22 4h-4" />
      <circle cx="4" cy="20" r="2" />
    </StrokeIcon>
  );
}

export function LightbulbIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5" />
      <path d="M9 18h6" />
      <path d="M10 22h4" />
    </StrokeIcon>
  );
}

/** 权限（C120）：lucide `shield`，v1.75.0 路径抄自 `icons/shield.svg` */
export function ShieldIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
    </StrokeIcon>
  );
}

/** 思考（C120）：lucide `brain`，v1.75.0 路径抄自 `icons/brain.svg` */
export function BrainIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M12 18V5" />
      <path d="M15 13a4.17 4.17 0 01-3-4 4.17 4.17 0 01-3 4" />
      <path d="M17.707 6.294A3 3 0 1012 5a3 3 0 10-5.707 1.294" />
      <path d="M17.996 5.125a4 4 0 012.526 5.77" />
      <path d="M18 18a4 4 0 002-7.465" />
      <path d="M19.967 17.482a4 4 0 11-7.967.517 4 4 0 11-7.967-.517" />
      <path d="M6 18a4 4 0 01-2-7.465" />
      <path d="M6.004 5.125a4 4 0 00-2.526 5.77" />
    </StrokeIcon>
  );
}

/** `code` 类别（codemode）：Lucide 的 `braces`，v1.75.0 路径原样抄自 `icons/braces.svg` */
export function BracesIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5c0 1.1.9 2 2 2h1" />
      <path d="M16 21h1a2 2 0 0 0 2-2v-5c0-1.1.9-2 2-2a2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1" />
    </StrokeIcon>
  );
}

/** 兜底类别（`other`）：一个点。它不是"没图标"，是"这一笔没有归类" */
export function DotIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <circle cx="12" cy="12" r="1" />
    </StrokeIcon>
  );
}

/** 设置（C144）：lucide `settings`，v1.75.0 路径抄自 `icons/settings.svg` */
export function SettingsIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915" />
      <circle cx="12" cy="12" r="3" />
    </StrokeIcon>
  );
}

/**
 * 停止 —— **唯一的实心图标**（2026-12-14 拍板：保持实心，不跟 `stroke` 那套走）。
 *
 * 为什么不直接用 lucide 的 `square`（`rect 3,3 18×18` 描边）：停止按钮全站是**实心方块**，
 * 改描边会显得发虚。
 *
 * 尺寸等价怎么算的：原来那支是 **10 网格里占满 10×10、rx 1.5**（渲染 10px）；
 * 这里用 **24 网格占满 + rx 3.6**，渲染 10px ⇒ 方块 10×10、圆角 1.5 —— 逐像素一致。
 * （详案最初写的 `12×12 居中` 渲染出来只有 5px，是量错了。）
 */
export function StopIcon(props: IconProps) {
  const { size = 24, className, style } = props;
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      className={className}
      style={style}
    >
      <rect width="24" height="24" rx="3.6" fill="currentColor" stroke="none" />
    </svg>
  );
}
