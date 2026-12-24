import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // jiti 要在运行时按扩展文件的路径去 require 依赖（node:fs 等）。让 Next
  // 把它留在服务端 node_modules 里；打进 bundle 后动态 require 会被编译成
  // 一个找不到模块的桩（生产冒烟里实际踩到过：audit-log 的 node:fs 加载失败）。
  serverExternalPackages: ["jiti"],
};

export default nextConfig;
