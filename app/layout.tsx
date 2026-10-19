import type { Metadata } from "next";
import "./globals.css";
import "./workbench-v9.css";
import "./workbench-v10.css";
import "./workbench-v12.css";
import "./workbench-v18.css";

export const metadata: Metadata = {
  title: "阅片搭子 | 多部位 X 线影像辅助分析",
  description: "面向多部位普通 X 线影像的教学科研工作台，支持部位选择与自定义、同次检查多图核对、AI 辅助分析、医师复核与报告导出。",
  icons: { icon: "/favicon.svg", shortcut: "/favicon.svg" },
};
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}
