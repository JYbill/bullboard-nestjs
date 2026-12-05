import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import { ConfigService } from "@nestjs/config";
import { Logger } from "@nestjs/common";
import Bull from "bull";
import { Queue, RedisConnection } from "bullmq";
import { BullAdapter } from "@bull-board/api/bullAdapter";
import { BullMQAdapter } from "@bull-board/api/bullMQAdapter";
import { BULLMQ_REDIS_PING_INTERVAL_MS, QueueType } from "@/enum/app.enum.js";
import type { EnvConfig } from "@/config/config.validate.d.js";
import { BullmqService } from "./bullmq.service.js";

const mocks = vi.hoisted(() => ({
  legacy: {
    on: vi.fn<(event: string, listener: (error: Error) => void) => void>(),
    isReady: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    client: { ping: vi.fn<() => Promise<string>>().mockResolvedValue("PONG") },
    close: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  },
  modern: {
    on: vi.fn<(event: string, listener: (error: Error) => void) => void>(),
    close: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  },
  redis: {
    status: "ready",
    ping: vi.fn<() => Promise<string>>().mockResolvedValue("PONG"),
    scan: vi.fn<() => Promise<[string, string[]]>>(),
    disconnect: vi.fn<() => void>(),
  },
  connectionClose: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
}));

vi.mock("bull", () => ({
  default: vi.fn<() => typeof mocks.legacy>(function () {
    return mocks.legacy;
  }),
}));
vi.mock("bullmq", () => ({
  Queue: vi.fn<() => typeof mocks.modern>(function () {
    return mocks.modern;
  }),
  RedisConnection: vi.fn<
    () => { on: typeof mocks.legacy.on; client: Promise<typeof mocks.redis>; close: typeof mocks.connectionClose }
  >(function () {
    return {
      on: vi.fn<(event: string, listener: (error: Error) => void) => void>(),
      client: Promise.resolve(mocks.redis),
      close: mocks.connectionClose,
    };
  }),
}));
vi.mock("@bull-board/api/bullAdapter", () => ({ BullAdapter: vi.fn<new () => object>(class {}) }));
vi.mock("@bull-board/api/bullMQAdapter", () => ({ BullMQAdapter: vi.fn<new () => object>(class {}) }));
describe("BullmqService queue configuration", () => {
  let service: BullmqService;
  const config: EnvConfig = {
    PORT: 3000,
    APP_ROOT: "/test",
    BULL_BOARD_USERNAME: "test",
    BULL_BOARD_PASSWORD_HASH: "test-hash",
    BULLMQ_CONFIG: [
      {
        host: "localhost",
        port: 6379,
        password: "",
        dbNum: 2,
        bullPrefix: "legacy",
        prefix: "督导#",
        queueType: QueueType.Bull,
        queues: ["paragraph"],
      },
      {
        host: "localhost",
        port: 6379,
        password: "",
        dbNum: 3,
        bullPrefix: "modern",
        prefix: "微助教#",
        queues: ["paragraph"],
      },
    ],
  };
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.redis.status = "ready";
    vi.useFakeTimers();
    service = new BullmqService(new ConfigService<EnvConfig>(config));
  });

  afterEach(async () => {
    await service.onApplicationShutdown();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  // 目的：防止旧 Bull 配置进入 BullMQ 分支，或丢失 Redis DB 与展示前缀。
  // 总结：两种协议分别创建对应队列和适配器，省略协议仍使用 BullMQ。
  it("selects matching adapters and preserves database and display prefixes", async () => {
    const adapters = await service.loadQueueAdapters();
    // 期待：Bull 使用独立连接参数；BullMQ 只为自己的配置创建共享连接。
    expect(Bull).toHaveBeenCalledExactlyOnceWith("paragraph", {
      redis: { host: "localhost", port: 6379, password: "", db: 2, connectTimeout: 10000 },
      prefix: "legacy",
    });
    expect(RedisConnection).toHaveBeenCalledExactlyOnceWith(
      { host: "localhost", port: 6379, password: "", db: 3, connectTimeout: 10000 },
      { blocking: false },
    );
    expect(Queue).toHaveBeenCalledExactlyOnceWith("paragraph", { connection: mocks.redis, prefix: "modern" });
    // 期待：适配器按协议分配，展示前缀与树分隔符保留。
    expect(BullAdapter).toHaveBeenCalledExactlyOnceWith(mocks.legacy, { prefix: "督导#", delimiter: "#" });
    expect(BullMQAdapter).toHaveBeenCalledExactlyOnceWith(mocks.modern, { prefix: "微助教#", delimiter: "#" });
    expect(adapters).toEqual([expect.any(BullAdapter), expect.any(BullMQAdapter)]);
  });

  // 目的：防止 Redis 分页、重复键或内部键让面板漏掉队列或出现伪队列。
  // 总结：自动发现只注册合法队列，每个名称注册一次，且保持稳定顺序。
  it("discovers distinct queues across Redis scan pages", async () => {
    const [, modernConfig] = config.BULLMQ_CONFIG;
    service = new BullmqService(
      new ConfigService<EnvConfig>({
        ...config,
        BULLMQ_CONFIG: [{ ...modernConfig, prefix: undefined, username: " operator ", queues: [] }],
      }),
    );
    mocks.redis.scan
      .mockResolvedValueOnce(["42", ["modern:zeta:meta", "other:skip:meta", "modern:skip:wait"]])
      .mockResolvedValueOnce(["0", ["modern:alpha:meta", "modern:zeta:meta", "modern::meta", "modern:skip:part:meta"]]);

    await service.loadQueueAdapters();

    // 期待：扫描从 Redis 返回的游标继续，并限定在当前队列前缀。
    expect(mocks.redis.scan).toHaveBeenNthCalledWith(1, "0", { MATCH: "modern:*:meta", COUNT: 100 });
    expect(mocks.redis.scan).toHaveBeenNthCalledWith(2, "42", { MATCH: "modern:*:meta", COUNT: 100 });
    // 期待：连接使用去除空格的 ACL 用户名，两个队列复用该连接。
    expect(RedisConnection).toHaveBeenCalledWith(expect.objectContaining({ username: "operator" }), {
      blocking: false,
    });
    expect(vi.mocked(Queue).mock.calls).toEqual([
      ["alpha", { connection: mocks.redis, prefix: "modern" }],
      ["zeta", { connection: mocks.redis, prefix: "modern" }],
    ]);
    // 期待：未配置展示前缀时，仅设置用来分组的分隔符。
    expect(BullMQAdapter).toHaveBeenCalledWith(mocks.modern, { delimiter: "#" });
  });

  // 目的：防止自动发现找不到队列时保留无用连接。
  // 总结：空结果仍可挂载面板，同时释放连接且不启动心跳。
  it("closes Redis when discovery finds no queues", async () => {
    const [, modernConfig] = config.BULLMQ_CONFIG;
    service = new BullmqService(
      new ConfigService<EnvConfig>({ ...config, BULLMQ_CONFIG: [{ ...modernConfig, queues: [] }] }),
    );
    mocks.redis.scan.mockResolvedValueOnce(["0", []]);

    const adapters = await service.loadQueueAdapters();
    await vi.advanceTimersByTimeAsync(BULLMQ_REDIS_PING_INTERVAL_MS);

    // 期待：面板使用空队列列表，Redis 已关闭且不会收到心跳。
    expect(adapters).toEqual([]);
    expect(mocks.connectionClose).toHaveBeenCalledOnce();
    expect(mocks.redis.ping).not.toHaveBeenCalled();
  });

  // 目的：防止扫描失败时泄漏已打开的 Redis 连接或吞掉原始错误。
  // 总结：启动失败会释放连接，正常关闭失败时退回到断开连接。
  it("disconnects Redis if closing it after a scan failure also fails", async () => {
    const [, modernConfig] = config.BULLMQ_CONFIG;
    service = new BullmqService(
      new ConfigService<EnvConfig>({ ...config, BULLMQ_CONFIG: [{ ...modernConfig, queues: [] }] }),
    );
    const scanError = new Error("scan failed");
    mocks.redis.scan.mockRejectedValueOnce(scanError);
    mocks.connectionClose.mockRejectedValueOnce(new Error("close failed"));

    // 期待：原始扫描错误传给启动方，连接已主动断开。
    await expect(service.loadQueueAdapters()).rejects.toBe(scanError);
    expect(mocks.redis.disconnect).toHaveBeenCalledOnce();
  });

  // 目的：防止 Redis TLS 配置漏传 CA 或客户端证书。
  // 总结：TLS 文件在启动时读取，读取结果交给共享连接。
  it("passes configured TLS files to Redis", async () => {
    const [, modernConfig] = config.BULLMQ_CONFIG;
    const ca = Buffer.from("test CA");
    const cert = Buffer.from("test certificate");
    const key = Buffer.from("test key");
    vi.spyOn(fs, "readFileSync").mockReturnValueOnce(ca).mockReturnValueOnce(cert).mockReturnValueOnce(key);
    service = new BullmqService(
      new ConfigService<EnvConfig>({
        ...config,
        BULLMQ_CONFIG: [{ ...modernConfig, ca: "ca.pem", clientCert: "cert.pem", clientKey: "key.pem" }],
      }),
    );

    await service.loadQueueAdapters();

    // 期待：Redis 收到文件内容，字段分别对应 CA、客户端证书和密钥。
    expect(RedisConnection).toHaveBeenCalledWith(expect.objectContaining({ tls: { ca, cert, key } }), {
      blocking: false,
    });
  });

  // 目的：防止一次 Redis 慢响应堆积多个心跳，或让之后的心跳永久停止。
  // 总结：未完成时跳过下一轮，失败后会记录原因并继续探活。
  it("skips overlapping heartbeats and recovers after a failed ping", async () => {
    const warning = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    const firstPing = Promise.withResolvers<string>();
    mocks.redis.ping.mockReturnValueOnce(firstPing.promise);
    await service.loadQueueAdapters();

    await vi.advanceTimersByTimeAsync(119_999);
    // 期待：默认间隔为 120 秒，到期前不会发送心跳。
    expect(mocks.redis.ping).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.redis.ping).toHaveBeenCalledOnce();

    await vi.advanceTimersByTimeAsync(BULLMQ_REDIS_PING_INTERVAL_MS);
    // 期待：上一轮探活还在等待时，第二个间隔没有发出新的请求。
    expect(mocks.redis.ping).toHaveBeenCalledOnce();

    firstPing.reject(new Error("timeout"));
    await vi.advanceTimersByTimeAsync(BULLMQ_REDIS_PING_INTERVAL_MS);
    // 期待：失败原因被记录，下一轮重新探活。
    expect(warning).toHaveBeenCalledWith(expect.stringContaining("原因 timeout"));
    expect(mocks.redis.ping).toHaveBeenCalledTimes(2);
  });

  // 目的：防止应用关闭后遗留队列连接或心跳定时器。
  // 总结：两种队列和 BullMQ 共享连接都被关闭，心跳停止。
  it("closes both queue types and stops the shared connection heartbeat", async () => {
    await service.loadQueueAdapters();
    await service.onApplicationShutdown();
    await vi.advanceTimersByTimeAsync(BULLMQ_REDIS_PING_INTERVAL_MS);
    // 期待：资源关闭一次，关闭后不再发送心跳。
    expect(mocks.legacy.close).toHaveBeenCalledTimes(1);
    expect(mocks.modern.close).toHaveBeenCalledTimes(1);
    expect(mocks.connectionClose).toHaveBeenCalledTimes(1);
    expect(mocks.redis.ping).not.toHaveBeenCalled();
  });
});
