import type { Metadata } from "next";
import "./globals.css";
import "./workbench-v9.css";
import "./workbench-v10.css";
import "./workbench-v12.css";

export const metadata: Metadata = {
  title: "阅片搭子 | 胸部影像工作台",
  description: "胸部 X 光片辅助判读教学科研原型，可查看初读与复核记录、编辑报告草稿并导出文本。",
  icons: { icon: "/favicon.svg", shortcut: "/favicon.svg" },
};
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}
