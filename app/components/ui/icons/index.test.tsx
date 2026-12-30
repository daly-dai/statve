// ============================================================
// ui/icons/index.test.tsx —— 图标规格的机器判据（C63）
// ============================================================
// 为什么是 `.tsx`：这里要写 JSX（`<Icon />`）。**不是因为 jsdom** —— 图标是纯函数
// 组件，`renderToStaticMarkup` 在 node 里渲染成字符串就够了（AGENTS 11.9 ②：组件/hook
// 不写 jsdom 测试）。
//
// 这一层守的是"规格"，不是"长得像"：24 网格 / 1.75 线宽 / currentColor / 圆角端点 /
// aria-hidden —— 以及"调用点传 size 一定生效"（大小靠 prop，不靠网格）。

import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AlertTriangleIcon,
  ArrowUpIcon,
  BookOpenIcon,
  BracesIcon,
  BrainIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CircleXIcon,
  CopyIcon,
  DotIcon,
  FileIcon,
  FilePenIcon,
  FolderIcon,
  FolderPlusIcon,
  GlobeIcon,
  InfoIcon,
  LightbulbIcon,
  ListChecksIcon,
  LoaderCircleIcon,
  MessageCircleQuestionIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  ShieldIcon,
  SparklesIcon,
  StopIcon,
  TerminalIcon,
  TrashIcon,
  type IconProps,
} from ".";

/** 描边型的全部 —— 加图标时**必须**加进这张表，否则规格没有守门人 */
const STROKE_ICONS: Array<[string, (props: IconProps) => React.ReactElement]> =
  [
    ["AlertTriangleIcon", AlertTriangleIcon],
    ["PencilIcon", PencilIcon],
    ["ChevronRightIcon", ChevronRightIcon],
    ["ChevronDownIcon", ChevronDownIcon],
    ["FolderIcon", FolderIcon],
    ["FolderPlusIcon", FolderPlusIcon],
    ["FileIcon", FileIcon],
    ["CopyIcon", CopyIcon],
    ["CheckIcon", CheckIcon],
    // ui/message 的四种描边状态图标（警告态复用 AlertTriangleIcon）
    ["CircleCheckIcon", CircleCheckIcon],
    ["CircleXIcon", CircleXIcon],
    ["InfoIcon", InfoIcon],
    ["LoaderCircleIcon", LoaderCircleIcon],
    // C158：模型删除
    ["TrashIcon", TrashIcon],
    ["PlusIcon", PlusIcon],
    ["ArrowUpIcon", ArrowUpIcon],
    // 过程行首的类别标记（2026-12-14 甲：图标替代汉字）
    ["BookOpenIcon", BookOpenIcon],
    ["SearchIcon", SearchIcon],
    ["FilePenIcon", FilePenIcon],
    ["TerminalIcon", TerminalIcon],
    ["GlobeIcon", GlobeIcon],
    ["MessageCircleQuestionIcon", MessageCircleQuestionIcon],
    ["ListChecksIcon", ListChecksIcon],
    ["SparklesIcon", SparklesIcon],
    ["LightbulbIcon", LightbulbIcon],
    // C120：权限 / 思考触发器（按钮里的图标）
    ["ShieldIcon", ShieldIcon],
    ["BrainIcon", BrainIcon],
    ["BracesIcon", BracesIcon],
    ["DotIcon", DotIcon],
    ["SettingsIcon", SettingsIcon],
  ];

describe("图标规格（描边型）", () => {
  it.each(STROKE_ICONS)(
    "%s：24 网格 / 1.75 / currentColor / 圆角 / aria-hidden",
    (_, Icon) => {
      const markup = renderToStaticMarkup(<Icon />);
      expect(markup).toContain('viewBox="0 0 24 24"');
      expect(markup).toContain('stroke-width="1.75"');
      expect(markup).toContain('fill="none"');
      expect(markup).toContain('stroke="currentColor"');
      expect(markup).toContain('stroke-linecap="round"');
      expect(markup).toContain('stroke-linejoin="round"');
      expect(markup).toContain('aria-hidden="true"');
      // 默认 24：网格 24 + 不传 size ⇒ 渲染 24（两个 24 别混淆）
      expect(markup).toContain('width="24"');
      expect(markup).toContain('height="24"');
    },
  );

  it("size 生效（大小靠 prop，不靠网格）", () => {
    // 真实调用点：目录行右箭头 12、路径铅笔 13、会话行 ＋ 18、发送 15
    expect(renderToStaticMarkup(<ChevronRightIcon size={12} />)).toContain(
      'width="12"',
    );
    expect(renderToStaticMarkup(<PencilIcon size={13} />)).toContain(
      'height="13"',
    );
    expect(renderToStaticMarkup(<FolderPlusIcon size={18} />)).toContain(
      'width="18"',
    );
    expect(renderToStaticMarkup(<ArrowUpIcon size={15} />)).toContain(
      'height="15"',
    );
  });
});

describe("StopIcon —— 唯一的实心图标", () => {
  it("占满 24 网格 + rx 3.6（渲染 10px 时与原来 10×10 / rx1.5 逐像素一致）", () => {
    const markup = renderToStaticMarkup(<StopIcon size={10} />);
    expect(markup).toContain('viewBox="0 0 24 24"');
    expect(markup).toContain('width="10"');
    expect(markup).toContain('rx="3.6"');
    expect(markup).toContain('fill="currentColor"');
    expect(markup).toContain('aria-hidden="true"');
    // 实心就是实心：不该带描边那套属性
    expect(markup).not.toContain("stroke-width");
  });
});
