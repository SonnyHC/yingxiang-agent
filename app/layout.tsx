import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "阅片搭子 | 面向影像医师的 AI Agent 辅助判读系统",
  description: "面向胸部 X 光片的 AI Agent 辅助判读教学科研原型，提供影像观察梳理、鉴别思路、可编辑报告与人工复核流程。",
  icons: { icon: "/favicon.svg", shortcut: "/favicon.svg" },
};
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}
