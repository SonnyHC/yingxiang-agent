import type { Metadata } from "next";
import "./globals.css";
import "./workbench-v9.css";
import "./workbench-v10.css";
import "./workbench-v12.css";

export const metadata: Metadata = {
  title: "阅片搭子 | 多部位 X 光辅助阅片 Agent",
  description: "面向胸部、四肢骨关节、脊柱、骨盆和腹部普通 X 光的教学科研工作台，支持同次检查多图、辅助判读、人工复核与报告导出。",
  icons: { icon: "/favicon.svg", shortcut: "/favicon.svg" },
};
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}
