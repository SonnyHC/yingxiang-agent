import { type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/app/app-styles.css';
import WorkbenchClient from '@/app/workbench/workbench-client';
import WorkbenchMotion from '@/components/workbench-motion';
import { openExternal, saveFile } from '../bridge';
import { requestDesktop } from './transport';

function WorkbenchLink({ children }: { children: ReactNode }) {
  return <a className="brand" href="#workspace" aria-label="返回阅片工作区顶部">{children}</a>;
}

const root = document.getElementById('root')!;

function openReference(event: MouseEvent) {
  if (event.button > 1 || !(event.target instanceof Element)) return;
  const link = event.target.closest<HTMLAnchorElement>('a[target="_blank"]');
  if (!link) return;
  event.preventDefault();
  if (link.protocol === 'https:') {
    void openExternal(link.href).catch(() => window.alert('请在浏览器中打开这个链接：\n' + link.href));
  }
}

root.addEventListener('click', openReference);
root.addEventListener('auxclick', openReference);
createRoot(root).render(
  <WorkbenchClient host="desktop" request={requestDesktop} BrandLink={WorkbenchLink}
    WorkbenchMotion={WorkbenchMotion} saveFile={saveFile} />
);
