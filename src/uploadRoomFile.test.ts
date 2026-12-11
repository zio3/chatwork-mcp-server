import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import nodePath from 'node:path';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  MockInstance,
  vi,
} from 'vitest';
import { ChatworkClient } from './chatworkClient';
import { isInsideDir, UPLOAD_MAX_BYTES, uploadRoomFile } from './toolCallbacks';

describe('uploadRoomFile', () => {
  let root: string;
  let allowed: string;
  let outside: string;
  let upload: MockInstance<ChatworkClient['upload']>;

  beforeEach(async () => {
    root = await mkdtemp(nodePath.join(tmpdir(), 'cw-upload-'));
    allowed = nodePath.join(root, 'allowed');
    outside = nodePath.join(root, 'outside');
    await mkdir(allowed);
    await mkdir(outside);
    vi.stubEnv('CHATWORK_API_TOKEN', 'token-for-test');
    vi.stubEnv('CHATWORK_UPLOAD_ALLOWED_DIRS', allowed);
    upload = vi.spyOn(ChatworkClient.prototype, 'upload');
    upload.mockResolvedValue({
      uri: 'https://api.chatwork.com/v2/rooms/1/files',
      ok: true,
      status: 200,
      response: '{"file_id":123}',
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  const call = (file_path: string, message?: string) =>
    uploadRoomFile({
      path: { room_id: 1 },
      body: message === undefined ? { file_path } : { file_path, message },
    });

  it('許可したフォルダの中のファイルを multipart で送る', async () => {
    const file = nodePath.join(allowed, 'a.png');
    await writeFile(file, Buffer.from([1, 2, 3]));

    const res = await call(file, 'こんにちは');

    expect(res.isError).toBeUndefined();
    expect(upload).toHaveBeenCalledTimes(1);
    const arg = upload.mock.calls[0]![0];
    expect(arg.path).toBe('/rooms/1/files');
    const sent = arg.form.get('file') as File;
    expect(sent.name).toBe('a.png');
    expect(sent.size).toBe(3);
    expect(arg.form.get('message')).toBe('こんにちは');
  });

  it('message が無ければ付けない', async () => {
    const file = nodePath.join(allowed, 'a.txt');
    await writeFile(file, 'x');
    await call(file);
    expect(upload.mock.calls[0]![0].form.has('message')).toBe(false);
  });

  it('許可したフォルダの外は送らない', async () => {
    const file = nodePath.join(outside, 'secret.txt');
    await writeFile(file, 'x');
    const res = await call(file);
    expect(res.isError).toBe(true);
    expect(upload).not.toHaveBeenCalled();
  });

  it('.. で外へ出るパスは送らない', async () => {
    const file = nodePath.join(outside, 'secret.txt');
    await writeFile(file, 'x');
    const res = await call(nodePath.join(allowed, '..', 'outside', 'secret.txt'));
    expect(res.isError).toBe(true);
    expect(upload).not.toHaveBeenCalled();
  });

  it('設定が無ければ使えない', async () => {
    vi.stubEnv('CHATWORK_UPLOAD_ALLOWED_DIRS', '');
    const file = nodePath.join(allowed, 'a.txt');
    await writeFile(file, 'x');
    const res = await call(file);
    expect(res.isError).toBe(true);
    expect(upload).not.toHaveBeenCalled();
  });

  it('相対パスは受け付けない', async () => {
    const res = await call('a.txt');
    expect(res.isError).toBe(true);
    expect(upload).not.toHaveBeenCalled();
  });

  it('5MB を超えるファイルは送らない', async () => {
    const file = nodePath.join(allowed, 'big.bin');
    await writeFile(file, Buffer.alloc(UPLOAD_MAX_BYTES + 1));
    const res = await call(file);
    expect(res.isError).toBe(true);
    expect(upload).not.toHaveBeenCalled();
  });

  it('無いファイル・フォルダはエラー', async () => {
    expect((await call(nodePath.join(allowed, 'none.txt'))).isError).toBe(true);
    expect((await call(allowed)).isError).toBe(true);
    expect(upload).not.toHaveBeenCalled();
  });

  it('API のエラーは isError で返す', async () => {
    upload.mockResolvedValue({
      uri: 'https://api.chatwork.com/v2/rooms/1/files',
      ok: false,
      status: 403,
      response: '{"errors":["x"]}',
    });
    const file = nodePath.join(allowed, 'a.txt');
    await writeFile(file, 'x');
    expect((await call(file)).isError).toBe(true);
  });
});

describe('isInsideDir', () => {
  const base = nodePath.resolve('/base/dir');
  it.each([
    [nodePath.join(base, 'a.txt'), true],
    [nodePath.join(base, 'sub', 'a.txt'), true],
    [base, false],
    [nodePath.resolve('/base/dir2/a.txt'), false],
    [nodePath.resolve('/base/a.txt'), false],
  ])('%s → %s', (file, expected) => {
    expect(isInsideDir(file, base)).toBe(expected);
  });
});
