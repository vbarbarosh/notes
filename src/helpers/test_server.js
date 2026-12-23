const body_parser = require('body-parser');
const express = require('express');
const express_routes = require('./express/express_routes');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const {setTimeout: pause} = require('timers/promises');

// Runs the given routes for a test, with an empty folder for the user's data.
async function test_server(routes, {user_uid = null} = {})
{
    const user_dir = await fs.mkdtemp(path.join(os.tmpdir(), 'notes-routes-'));

    const app = express();
    app.use(body_parser.json());
    app.use(function (req, res, next) {
        req.log = function () {};
        req.user_dir = user_dir;
        req.user_uid = user_uid;
        next();
    });
    express_routes(app, routes);
    app.use(function (error, req, res, next) {
        res.status(error.status || (error.code === 'ENOENT' ? 404 : 500)).send({error: error.message});
    });

    const server = await new Promise(function (resolve) {
        const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    const base_url = `http://127.0.0.1:${server.address().port}`;

    return {base_url, server, user_dir, send_json, send_file, read_temp_uploads, close};

    function send_json(method, url, body) {
        return fetch(`${base_url}${url}`, {
            method,
            headers: {'Content-Type': 'application/json'},
            body: body === undefined ? undefined : JSON.stringify(body),
        });
    }

    function send_file(method, url, field, name, contents) {
        const form = new FormData();
        form.append(field, new Blob([contents]), name);
        return fetch(`${base_url}${url}`, {method, body: form});
    }

    // What requests left there: a refused file goes right after the answer.
    async function read_temp_uploads() {
        const dir = path.join(user_dir, 'temp-uploads');
        for (let i = 0; i < 100 && (await fs.readdir(dir)).length; ++i) {
            await pause(10);
        }
        return fs.readdir(dir);
    }

    async function close() {
        await new Promise(v => server.close(v));
        await fs.rm(user_dir, {recursive: true, force: true});
    }
}

module.exports = test_server;
