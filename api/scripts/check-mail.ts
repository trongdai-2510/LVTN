import 'dotenv/config';
import knex from 'knex';
import { deliver, operationsTransport, readMail } from '../src/modules/operations/mailSettings';
import { testLetter } from '../src/modules/operations/mailTemplates';

async function check() {
  const recipient = process.argv[2];
  if (
    recipient &&
    (!/^[A-Za-z0-9._+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(recipient) || process.argv.length !== 3)
  )
    throw new Error('Chỉ nhập một địa chỉ nhận.');
  const db = knex(require('../knexfile').development);
  try {
    const config = await readMail(db);
    if (recipient) {
      await deliver(db, config, recipient, testLetter());
      console.log('Máy chủ SMTP đã tiếp nhận một thư thử.');
    } else {
      const mail = operationsTransport(config);
      try {
        await mail.verify();
        console.log('Kết nối SMTP thành công. Chưa gửi thư.');
      } finally {
        mail.close();
      }
    }
  } finally {
    await db.destroy();
  }
}
check().catch((error) => {
  console.error(
    'Không thể kiểm tra SMTP.',
    error.code ?? 'Kiểm tra cấu hình và địa chỉ nhận.',
    error.responseCode ?? '',
  );
  process.exitCode = 1;
});
