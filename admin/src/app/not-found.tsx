
import { LinkButton } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';

export default function NotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-6">
      <Card className="max-w-lg p-8 text-center">
        <h1 className="text-xl font-semibold text-slate-900">Không tìm thấy màn hình</h1>
        <p className="mt-2 text-sm text-slate-500">Trang này không còn tồn tại hoặc đường dẫn chưa đúng.</p>
        <LinkButton href="/dashboard" className="mt-5">Về tổng quan</LinkButton>
      </Card>
    </main>
  );
}
