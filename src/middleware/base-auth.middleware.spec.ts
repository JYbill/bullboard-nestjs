import { createHash } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import type { Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { BasicAuthMiddleware } from "./base-auth.middleware.js";

const username = "operator";
const password = "test-password";
const passwordHash = createHash("sha256").update(password).digest("hex");

describe("Bull Board Basic Auth", () => {
  // 目的：确认有效凭据能够进入后续面板路由。
  // 总结：用户名和密码校验通过后放行，认证中间件不结束响应。
  it("passes valid credentials to the dashboard", async () => {
    const { middleware, req, res, next } = prepareRequest(basicHeader(username, password));
    await middleware.use(req, res, next);

    // 期待：后续路由执行一次，中间件未返回错误状态。
    expect(next).toHaveBeenCalledOnce();
    expect(res.sendStatus).not.toHaveBeenCalled();
  });

  // 目的：防止匿名请求、非 Basic 凭据或错误凭据进入面板。
  // 总结：拒绝这些请求时统一返回 Basic Auth challenge。
  it.each([
    { name: "missing header", authorization: undefined },
    { name: "other authorization scheme", authorization: "Bearer token" },
    { name: "unknown username", authorization: basicHeader("other-user", password) },
    { name: "wrong password", authorization: basicHeader(username, "wrong-password") },
  ])("rejects $name", async ({ authorization }) => {
    const { middleware, req, res, next } = prepareRequest(authorization);
    await middleware.use(req, res, next);

    // 期待：返回 401 和浏览器登录所需的 challenge，后续路由没有执行。
    expect(res.setHeader).toHaveBeenCalledExactlyOnceWith(
      "WWW-Authenticate",
      'Basic realm="Restricted Area", charset="UTF-8"',
    );
    expect(res.sendStatus).toHaveBeenCalledExactlyOnceWith(401);
    expect(next).not.toHaveBeenCalled();
  });
});

function basicHeader(user: string, secret: string): string {
  return `Basic ${Buffer.from(`${user}:${secret}`).toString("base64")}`;
}

function prepareRequest(authorization: string | undefined) {
  const config = new ConfigService({
    BULL_BOARD_USERNAME: username,
    BULL_BOARD_PASSWORD_HASH: passwordHash,
  });
  const req = { get: (name: string) => (name === "authorization" ? authorization : undefined) } as Request;
  const res = {
    setHeader: vi.fn<Response["setHeader"]>(),
    sendStatus: vi.fn<Response["sendStatus"]>(),
  };
  return {
    middleware: new BasicAuthMiddleware(config),
    req,
    res: res as typeof res & Response,
    next: vi.fn<() => void>(),
  };
}
