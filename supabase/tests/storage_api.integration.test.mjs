import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

const enabled = process.env.MIXER_STORAGE_API_TEST === "1";

test(
  "Supabase Storage API enforces owner access for private media and avatar objects",
  {
    skip: enabled ? false : "Set MIXER_STORAGE_API_TEST=1 with disposable local Supabase credentials.",
    timeout: 20_000,
  },
  async (t) => {
    const baseUrl = process.env.MIXER_SUPABASE_URL;
    const anonKey = process.env.MIXER_SUPABASE_ANON_KEY;
    const serviceRoleKey = process.env.MIXER_SUPABASE_SERVICE_ROLE_KEY;
    assert.ok(baseUrl && anonKey && serviceRoleKey, "local Supabase URL and keys are required");

    const url = new URL(baseUrl);
    assert.ok(
      ["localhost", "127.0.0.1", "::1"].includes(url.hostname),
      "this opt-in integration test is restricted to loopback Supabase",
    );

    const password = `${randomUUID()}-Mixer-local-test!`;
    const suffix = randomUUID();
    const users = [];
    const uploaded = [];

    async function authRequest(path, token, init = {}) {
      return fetch(new URL(`/auth/v1${path}`, url), {
        ...init,
        headers: {
          apikey: anonKey,
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(init.body ? { "content-type": "application/json" } : {}),
          ...init.headers,
        },
      });
    }

    async function createUser(label) {
      const email = `mixer-storage-${label}-${suffix}@example.invalid`;
      const response = await authRequest("/signup", null, {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      assert.ok(response.ok, `local auth signup failed (HTTP ${response.status})`);
      const signup = await response.json();
      const user = signup.user ?? signup;
      assert.ok(user.id, "local auth signup did not return a user id");

      let accessToken = signup.access_token;
      if (!accessToken) {
        const loginResponse = await authRequest("/token?grant_type=password", null, {
          method: "POST",
          body: JSON.stringify({ email, password }),
        });
        assert.ok(loginResponse.ok, `local auth login failed (HTTP ${loginResponse.status})`);
        accessToken = (await loginResponse.json()).access_token;
      }
      assert.ok(accessToken, "local auth did not return an access token");
      const result = { id: user.id, accessToken };
      users.push(result);
      return result;
    }

    async function storageRequest(bucket, objectPath, token, method, body) {
      return fetch(new URL(`/storage/v1/object/${bucket}/${objectPath}`, url), {
        method,
        headers: {
          apikey: anonKey,
          authorization: `Bearer ${token}`,
          ...(body ? { "content-type": "image/png" } : {}),
        },
        body,
      });
    }

    t.after(async () => {
      for (const object of uploaded) {
        await storageRequest(object.bucket, object.path, object.owner.accessToken, "DELETE").catch(() => {});
      }
      for (const user of users) {
        await fetch(new URL(`/auth/v1/admin/users/${user.id}`, url), {
          method: "DELETE",
          headers: {
            apikey: serviceRoleKey,
            authorization: `Bearer ${serviceRoleKey}`,
          },
        }).catch(() => {});
      }
    });

    const owner = await createUser("owner");
    const other = await createUser("other");
    const objectPath = `${owner.id}/${suffix}.png`;
    const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

    for (const bucket of ["avatars", "media"]) {
      const upload = await storageRequest(bucket, objectPath, owner.accessToken, "POST", pngHeader);
      assert.ok(upload.ok, `${bucket} owner upload failed (HTTP ${upload.status})`);
      uploaded.push({ bucket, path: objectPath, owner });

      const ownerRead = await storageRequest(bucket, objectPath, owner.accessToken, "GET");
      assert.equal(ownerRead.status, 200, `${bucket} owner can read their object`);

      const otherRead = await storageRequest(bucket, objectPath, other.accessToken, "GET");
      assert.notEqual(otherRead.status, 200, `${bucket} other user cannot read the object`);

      const otherDelete = await storageRequest(bucket, objectPath, other.accessToken, "DELETE");
      assert.notEqual(otherDelete.status, 200, `${bucket} other user cannot delete the object`);

      const ownerDelete = await storageRequest(bucket, objectPath, owner.accessToken, "DELETE");
      assert.equal(ownerDelete.status, 200, `${bucket} owner can delete their object`);
      uploaded.pop();
    }
  },
);
