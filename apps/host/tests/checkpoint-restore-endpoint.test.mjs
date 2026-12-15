/**
 * The restore endpoint's answer for a partial failure. No host starts and no
 * file is touched: the restore function is a stand-in that throws the failure
 * the checkpoint code sends after it changed some files.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { restoreReply, sendRestoreReply } from '../server/checkpoint-route.mjs';

function fakeResponse() {
    return {
        status: null,
        headers: null,
        body: '',
        writeHead(status, headers) {
            this.status = status;
            this.headers = headers;
        },
        end(body) {
            this.body = body;
        },
    };
}

test('a partial restore reply keeps the backupId and the files changed before the failure, without touching files', () => {
    const request = {
        chatId: 'chat-virtual',
        checkpointId: 'point-virtual',
        files: ['/virtual/notes.txt', '/virtual/blocked/child.txt'],
    };
    const failure = new Error('“child.txt” could not be put back: not a folder');
    failure.backupId = 'backup-virtual';
    failure.files = ['/virtual/notes.txt'];
    let seen = null;

    const reply = restoreReply({
        body: request,
        restore(input) {
            seen = input;
            throw failure;
        },
        dir: '/virtual/checkpoints',
        sessionsFile: '/virtual/agent/sessions.json',
    });

    assert.deepEqual(seen, {
        dir: '/virtual/checkpoints',
        sessionsFile: '/virtual/agent/sessions.json',
        chatId: request.chatId,
        checkpointId: request.checkpointId,
        files: request.files,
    }, 'the endpoint passes the request to the restore');
    assert.equal(reply.status, 400);
    assert.equal(reply.body.error, failure.message);
    assert.equal(reply.body.backupId, 'backup-virtual', 'the copy made before the failure stays available');
    assert.deepEqual(reply.body.files, ['/virtual/notes.txt'], 'the files changed before the failure are returned');

    const response = fakeResponse();
    sendRestoreReply(response, reply);
    assert.equal(response.status, 400);
    assert.equal(response.headers['content-type'], 'application/json; charset=utf-8');
    assert.deepEqual(JSON.parse(response.body), reply.body, 'the route sends the same body');
});
