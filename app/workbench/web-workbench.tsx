"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import type { ReactNode } from "react";
import SessionControls, { authenticatedFetch } from "@/components/session-controls";
import WorkbenchClient from "./workbench-client";

// GSAP starts a timer on import. The hosted workbench loads it only in the browser.
const WebMotion = dynamic(() => import("@/components/workbench-motion"), { ssr: false });

function HomeLink({ children }: { children: ReactNode }) {
  return <Link className="brand" href="/" aria-label="阅片搭子首页">{children}</Link>;
}

export default function WebWorkbench() {
  return <WorkbenchClient host="web" request={authenticatedFetch} BrandLink={HomeLink}
    WorkbenchMotion={WebMotion} sessionControls={<SessionControls />}/>;
}
