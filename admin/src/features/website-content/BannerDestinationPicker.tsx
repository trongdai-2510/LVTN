'use client';
import { WebsitePagePicker } from './WebsitePagePicker';
export function BannerDestinationPicker(props: {
  inputId: string; value: string; onChange: (value: string) => void;
  readOnly: boolean; error?: string; placeholder?: string; allowExternal?: boolean;
}) { return <WebsitePagePicker {...props} allowExternal={props.allowExternal ?? true} purpose="destination" />; }
