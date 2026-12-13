import { expect, type Page, type Locator } from '@playwright/test';

export async function openNiaAction(scope: Page | Locator, action: 'Tra cứu' | 'Cập nhật') {
  const direct=scope.getByRole('button',{name:action==='Tra cứu'?/^Tìm thông tin/:/^(Chỉnh sửa nội dung|Sửa nội dung đang mở)/});
  await expect.poll(async()=>await direct.isVisible()||await scope.getByRole('button',{name:'Thêm thao tác',exact:true}).isVisible()).toBe(true);
  if(await direct.isVisible()){await direct.click();return;}
  await scope.getByRole('button', { name: 'Thêm thao tác', exact: true }).click();
  await scope.getByRole('button', { name: action, exact: true }).click();
}

export async function pickNiaRecord(page: Page, name: string) {
  const dialog = page.getByRole('dialog', { name: /^(Soạn thay đổi|Tra cứu dữ liệu)$/ });
  await dialog.getByRole('searchbox').fill(name);
  await dialog.getByRole('button').filter({ hasText: name }).click();
  await expect(dialog.getByRole('button', { name: 'Chọn mục khác', exact: true })).toBeVisible();
}
