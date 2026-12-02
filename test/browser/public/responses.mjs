import assert from 'node:assert/strict';
import { expect } from '../dependencies.mjs';
import { mockApi, pageOf, waitForApplication } from '../browser-fixtures.mjs';
import { unavailable, rounded } from './support.mjs';

async function commentReplyRecovery(browser, base) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
  const comment = (id, comment_content, reply_count = 0) => ({
    id, comment_content, reply_count, user_id: null, username: null,
    avatar: null, create_time: null, parent_username: null,
  });
  const root = comment(1, 'Original comment', 6);
  const replies = Array.from({ length: 6 }, (_, index) => comment(index + 2, `Earlier reply ${index + 1}`));
  const other = comment(20, 'Unrelated comment', 6);
  const otherReplies = Array.from({ length: 6 }, (_, index) => comment(index + 21, `Separate reply ${index + 1}`));
  const { promise: delayedSubmission, resolve: releaseSubmission } = Promise.withResolvers();
  const { promise: delayedRefresh, resolve: releaseRefresh } = Promise.withResolvers();
  const replyReads = [], otherReads = [], submissions = [];
  const commentsUrl = '**/api/v1/message-comments?*';
  let posted = false, failReplyPage = true, rootRefreshFailed = false;
  await mockApi(page, { authenticated: false });
  await page.route(commentsUrl, async route => {
    if (posted && !rootRefreshFailed) {
      await delayedRefresh;
      rootRefreshFailed = true;
      return unavailable(route);
    }
    return route.fulfill({ json: pageOf([root, other], new URL(route.request().url())) });
  });
  await page.route('**/api/v1/message-comments/1/replies?*', route => {
    const response = pageOf(replies, new URL(route.request().url()));
    replyReads.push(response.page);
    if (posted && response.page === 2) response.total += 20;
    return failReplyPage && response.page === 2 ? unavailable(route) : route.fulfill({ json: response });
  });
  await page.route('**/api/v1/message-comments/20/replies?*', route => {
    const result = pageOf(otherReplies, new URL(route.request().url()));
    otherReads.push(result.page);
    return route.fulfill({ json: result });
  });
  await page.route('**/api/v1/message-comments', async route => {
    const submission = route.request().postDataJSON();
    assert.equal(submission.parent_comment_id, root.id);
    submissions.push(submission);
    if (submissions.length === 1) {
      await delayedSubmission;
      return unavailable(route);
    }
    const reply = comment(8, 'Newest reply');
    replies.push(reply);
    root.reply_count++;
    posted = true;
    return route.fulfill({ json: reply });
  });
  const floor = page.locator('.comment-floor').filter({ hasText: 'Original comment' });
  const otherFloor = page.locator('.comment-floor').filter({ hasText: 'Unrelated comment' });
  const rows = floor.locator('.comment-replies .public-comment');
  const otherRows = otherFloor.locator('.comment-replies .public-comment');
  const retry = page.getByRole('button', { name: 'Try again', exact: true });
  try {
    await page.goto(`${base}/message?lang=en`);
    const messageInput = page.getByRole('textbox', { name: 'Send a message', exact: true });
    await messageInput.focus();
    await expect(messageInput).toHaveCSS('outline-width', '3px');
    await expect(rows).toHaveCount(5);
    await floor.getByRole('button', { name: 'Show 1 more replies', exact: true }).click();
    await expect(retry).toBeVisible();
    await expect(rows).toHaveCount(5);
    failReplyPage = false;
    await retry.click();
    await expect(rows).toHaveCount(6);
    assert.deepEqual(replyReads, [1, 2, 2]);
    await otherFloor.getByRole('button', { name: 'Show 1 more replies', exact: true }).click();
    await expect(otherRows).toHaveCount(6);

    replyReads.length = 0;
    await page.setViewportSize({ width: 320, height: 640 });
    await floor.locator(':scope > .public-comment').getByRole('button', { name: 'Reply', exact: true }).click();
    const editor = page.getByRole('textbox', { name: 'Write your thoughts', exact: true });
    await editor.fill('Newest reply');
    await page.getByRole('button', { name: 'Post anonymous comment', exact: true }).press('Enter');
    await expect.poll(() => submissions.length).toBe(1);
    const posting = page.getByRole('button', { name: 'Posting…', exact: true });
    await expect(posting).toBeDisabled();
    await expect(posting).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    releaseSubmission();
    await expect(page.getByRole('alert')).toContainText('Your comment submission is not yet confirmed.');
    const confirmSubmission = page.getByRole('button', { name: 'Confirm original submission', exact: true });
    await expect(confirmSubmission).toBeEnabled();
    await expect(confirmSubmission).toBeFocused();
    await expect(confirmSubmission).toBeInViewport();
    await expect(editor).toBeDisabled();
    await expect(editor).toHaveValue('Newest reply');
    assert.equal(submissions.length, 1, 'The disabled submit button blocks repeated keys while waiting');
    const pendingRefresh = page.waitForRequest(commentsUrl);
    await page.keyboard.press('Enter');
    await pendingRefresh;
    assert.deepEqual(submissions, [submissions[0], submissions[0]], 'Keyboard confirmation replays only the original submission');
    await expect(page.getByText('Your comment has been posted.', { exact: true })).toBeVisible();
    releaseRefresh();
    await expect(retry).toBeVisible();
    await waitForApplication(page);
    const retainedReplies = await rows.count();
    await retry.click();
    await expect(floor.getByRole('button', { name: 'Show 2 more replies', exact: true })).toBeVisible();
    await waitForApplication(page);
    assert.deepEqual(replyReads, [1], 'Read reply page 1 once for the refreshed floor');
    assert.deepEqual(otherReads, [1, 2], 'An unrelated floor keeps its loaded replies');
    await expect(otherRows).toHaveCount(6);
    assert.equal(retainedReplies, 6, 'Keep the previous replies while the floor refresh fails');
    await floor.getByRole('button', { name: 'Show 2 more replies', exact: true }).click();
    await expect(rows).toHaveCount(7);
    await expect(rows.last()).toContainText('Newest reply');
    await expect(floor.locator('.comment-more')).toHaveCount(0);
  } finally {
    releaseSubmission();
    releaseRefresh();
    await page.close();
  }
}

async function guestbookMessageRecovery(browser, base) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 320, height: 480 }, reducedMotion: 'reduce' });
  const { promise: rejectedSubmission, resolve: rejectSubmission } = Promise.withResolvers();
  const { promise: pendingWall, resolve: releaseWall } = Promise.withResolvers();
  const draft = '🦉'.repeat(60);
  const earlier = 'An earlier guestbook note';
  const post = (id, message) => ({ id, user_id: null, username: null, avatar: null, message, image_path: null, create_time: null });
  const submissions = [];
  let wallReads = 0;
  await mockApi(page, { authenticated: false });
  await page.route('**/api/v1/tree-hole', async route => {
    if (++wallReads === 1) {
      await pendingWall;
      return unavailable(route);
    }
    return route.fulfill({ json: [post(1, 'Stale copy of the new post'), post(2, earlier)] });
  });
  await page.route('**/api/v1/tree-hole/guest', async route => {
    const { message } = route.request().postDataJSON();
    submissions.push(message);
    if (submissions.length === 1) {
      await rejectedSubmission;
      return route.fulfill({ status: 429, json: { code: 'too_many_requests', retryable: true } });
    }
    return route.fulfill({ json: post(1, message) });
  });
  try {
    await page.goto(`${base}/message?lang=en`);
    const form = page.locator('.message-form-wrap');
    const editor = form.getByRole('textbox', { name: 'Send a message', exact: true });
    const send = form.getByRole('button', { name: 'Send', exact: true });
    await expect(send).toBeDisabled();
    await editor.fill('a'.repeat(61));
    await expect(editor).toHaveAccessibleDescription('Messages can be at most 60 characters.');
    await expect(send).toBeDisabled();
    await editor.fill(draft);
    await expect(editor).toHaveValue(draft);
    await page.keyboard.press('Tab');
    await expect(send).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => submissions.length).toBe(1);
    const sending = form.getByRole('button', { name: 'Sending…', exact: true });
    await expect(sending).toBeDisabled();
    await expect(sending).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    rejectSubmission();
    const alert = form.getByRole('alert').filter({ hasText: 'Too many requests' });
    await expect(alert).toHaveText('Too many requests. Please try again later.');
    await expect(alert).toBeInViewport({ ratio: 1 });
    await expect(editor).toHaveValue(draft);
    await expect(send).toBeEnabled();
    await expect(send).toBeFocused();
    await expect(send).toBeInViewport({ ratio: 1 });
    assert.deepEqual(submissions, [draft]);
    releaseWall();
    const wallAlert = form.getByRole('alert').filter({ hasText: 'Unable to load messages' });
    await expect(wallAlert).toBeVisible();
    await expect(alert).toBeVisible();

    await page.keyboard.press('Enter');
    await expect(page.locator('.message-barrage-item')).toHaveText(draft);
    await expect(editor).toHaveValue('');
    await expect(editor).toBeFocused();
    await expect(send).toBeDisabled();
    await expect(alert).toHaveCount(0);
    await expect(wallAlert).toBeVisible();
    assert.deepEqual(submissions, [draft, draft]);
    await wallAlert.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(page.locator('.message-barrage-item')).toHaveText([draft, earlier]);
    await expect(wallAlert).toHaveCount(0);
    assert.equal(wallReads, 2);
  } finally {
    rejectSubmission();
    releaseWall();
    await page.close();
  }
}

async function commentCharacterLimit(browser, base) {
  const page = await browser.newPage({ locale: 'en' });
  const submissions = [];
  await mockApi(page, { authenticated: false });
  await page.route('**/api/v1/message-comments', route => {
    const { content } = route.request().postDataJSON();
    submissions.push(content);
    return route.fulfill({ json: {
      id: 1, user_id: null, username: null, avatar: null, comment_content: content,
      create_time: null, parent_username: null, reply_count: 0,
    } });
  });
  try {
    await page.goto(`${base}/message?lang=en`);
    const editor = page.getByRole('textbox', { name: 'Write your thoughts', exact: true });
    const submit = page.getByRole('button', { name: 'Post anonymous comment', exact: true });
    await editor.fill('a'.repeat(1025));
    await expect(editor).toHaveAccessibleDescription('Comments can be at most 1024 characters.');
    await expect(submit).toBeDisabled();

    const withinLimit = '🦉'.repeat(1024);
    await editor.fill(withinLimit);
    await expect(editor).toHaveValue(withinLimit);
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(page.getByText('Your comment has been posted.', { exact: true })).toBeVisible();
    assert.deepEqual(submissions, [withinLimit]);
  } finally { await page.close(); }
}

async function guestbookReducedMotion(browser, base) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 320, height: 640 }, reducedMotion: 'reduce' });
  const messages = Array.from({ length: 8 }, (_, index) => ({
    id: index + 1, message: `Guestbook note ${index + 1} from a reader enjoying the album.`,
    user_id: null, username: null, avatar: null, image_path: null, create_time: null,
  }));
  await mockApi(page, { authenticated: false });
  await page.route('**/api/v1/tree-hole', route => route.fulfill({ json: messages }));
  try {
    await page.goto(`${base}/message?lang=en`);
    await page.evaluate(() => document.documentElement.style.setProperty('font-size', '32px', 'important'));
    await expect(page.locator('html')).toHaveCSS('font-size', '32px');
    const wall = page.locator('.message-barrage');
    const items = wall.locator('.message-barrage-item');
    await expect(items).toHaveText(messages.map(item => item.message));
    await expect(items.last()).toHaveCSS('border-top-left-radius', rounded);
    await expect.poll(() => wall.evaluate(node => {
      const bounds = node.getBoundingClientRect();
      const composer = document.querySelector('.message-form-wrap').getBoundingClientRect();
      const comments = document.querySelector('.message-comment-wrap').getBoundingClientRect();
      return bounds.top >= composer.bottom && bounds.bottom <= comments.top
        && [...node.querySelectorAll('.message-barrage-item > span')].every(text => {
          const range = document.createRange();
          range.selectNodeContents(text);
          const content = range.getBoundingClientRect();
          return content.top >= bounds.top && content.bottom <= bounds.bottom
            && content.left >= bounds.left && content.right <= bounds.right;
        });
    })).toBe(true);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect(items.first()).toHaveCSS('animation-name', 'message-float');
    await expect(wall).toHaveCSS('position', 'absolute');
  } finally { await page.close(); }
}

export const responses = {
  'comment reply recovery': commentReplyRecovery,
  'guestbook message recovery': guestbookMessageRecovery,
  'comment character limit': commentCharacterLimit,
  'guestbook reduced motion': guestbookReducedMotion,
};
