"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import SessionControls, { authenticatedFetch } from "@/components/session-controls";
import WorkbenchClient from "./workbench-client";

function HomeLink({ children }: { children: ReactNode }) {
  return <Link className="brand" href="/" aria-label="阅片搭子首页">{children}</Link>;
}

export default function WebWorkbench({ analysisBodyLimit }: { analysisBodyLimit?: number }) {
  return <WorkbenchClient host="web" request={authenticatedFetch} BrandLink={HomeLink} analysisBodyLimit={analysisBodyLimit}
    sessionControls={<SessionControls />}/>;
}
