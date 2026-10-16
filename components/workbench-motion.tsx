"use client";

import { useWorkbenchMotion } from "@/hooks/use-workbench-motion";

type Props = {
  rootRef: Parameters<typeof useWorkbenchMotion>[0];
  state: Parameters<typeof useWorkbenchMotion>[1];
};

export default function WorkbenchMotion({ rootRef, state }: Props) {
  useWorkbenchMotion(rootRef, state);
  return null;
}
