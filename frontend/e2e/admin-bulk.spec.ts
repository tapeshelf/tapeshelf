import { expect, test } from '@playwright/test';

import { makeAdmin, newUser, registerAndVerify, runSql } from './account';

test('admin selection follows the filter across pages and deletes only confirmed tickets', async ({
  page,
}) => {
  const admin = newUser('batch');
  await registerAndVerify(page, admin);
  makeAdmin(admin.username);
  const marker = 'batch-' + Date.now();
  runSql(
    `INSERT INTO "SupportTicket" (id, "userId", topic, subject, "activityAt")
    SELECT gen_random_uuid(), u.id, 'QUESTION', CASE WHEN i = 107 THEN 'outside' ELSE $2 || ' ' || i END, now() - i * interval '1 second'
    FROM "User" u CROSS JOIN generate_series(1,107) i WHERE u.username=$1`,
    [admin.username, marker],
  );
  await page.goto('/admin/users');
  await page.getByTestId('admin-users-search').fill(admin.username);
  await expect(page.getByTestId('row-select')).toHaveCount(1);
  await expect(page.getByTestId('row-select')).toBeDisabled();
  await expect(page.getByTestId('select-all')).toBeDisabled();

  const handle = 'temp' + Date.now().toString(36);
  runSql(
    `INSERT INTO "User" (id, username, email, "displayName", "updatedAt")
    SELECT gen_random_uuid(), $1 || i, $1 || i || '@example.com', 'Temporary', now()
    FROM generate_series(1,2) i`,
    [handle],
  );
  await page.getByTestId('admin-users-search').fill(handle);
  await expect(page.getByTestId('row-select')).toHaveCount(2);
  await page.getByTestId('select-all').check();
  await page.getByTestId('bulk-delete').click();
  await page.getByTestId('prompt-input').fill('1');
  await expect(page.getByTestId('prompt-confirm')).toBeDisabled();
  await page.getByTestId('prompt-input').fill('2');
  await page.getByTestId('prompt-confirm').click();
  await expect(page.getByTestId('row-select').first()).toBeDisabled();
  await expect(page.getByTestId('row-select').last()).toBeDisabled();
  await expect(page.getByTestId('select-all')).toBeDisabled();

  await page.goto('/admin/support');
  const search = page.getByTestId('admin-support-search');
  const boxes = page.getByTestId('row-select');
  const count = page.getByTestId('selection-count');
  await search.fill(marker + ' 10');
  await expect(boxes).toHaveCount(8);
  await boxes.first().click();
  await expect(boxes.first()).toBeChecked();
  await boxes.nth(2).click({ modifiers: ['Shift'] });
  await expect(count).toContainText('3');
  await page.getByTestId('bulk-delete').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(count).toContainText('3');
  await search.fill(marker);
  await expect(boxes).toHaveCount(30);
  await expect(count).toHaveCount(0);
  await page.getByTestId('select-all').check();
  await expect(count).toContainText('106');
  await expect(boxes.last()).toBeChecked();
  await boxes.first().click();
  await expect(count).toContainText('105');
  if (process.env['VS_SHOTS_DIR'])
    await page.screenshot({ path: process.env['VS_SHOTS_DIR'] + '/admin-bulk.png' });
  await page.getByTestId('bulk-delete').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete selected' }).click();
  await expect(boxes).toHaveCount(1);
  await expect(boxes.first()).not.toBeChecked();
  await expect(page.getByTestId('admin-support-table')).toContainText(marker + ' 1');
  expect(
    runSql(
      `SELECT subject FROM "SupportTicket" WHERE "userId"=(SELECT id FROM "User" WHERE username=$1) ORDER BY subject`,
      [admin.username],
    ),
  ).toEqual([{ subject: marker + ' 1' }, { subject: 'outside' }]);
});
