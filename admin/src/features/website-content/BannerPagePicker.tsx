'use client';
import { WebsitePagePicker } from './WebsitePagePicker';
export { isBannerPagePath } from './WebsitePagePicker';
export function BannerPagePicker(props: {
  inputId: string; value: string; readOnly: boolean; error?: string;
  placeholder?: string; onChange: (value: string) => void;
}) { return <WebsitePagePicker {...props} purpose="placement" />; }
