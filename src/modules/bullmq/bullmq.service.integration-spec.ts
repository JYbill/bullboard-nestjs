import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import { expect, it } from "vitest";
import { loadBullmqConfig } from "@/config/bullmq.config.js";
import { QueueType } from "@/enum/app.enum.js";
import { BullmqService } from "./bullmq.service.js";

const redisConfigIndex = process.env.BULLBOARD_TEST_REDIS_INDEX;

// 使用显式选定的 Redis 配置，扫描专用前缀且不创建队列。
it.skipIf(redisConfigIndex === undefined)("resolves the queue service through Nest and scans Redis", async () => {
  const config = loadBullmqConfig(process.cwd())[Number(redisConfigIndex)];
  if (!config || config.queueType === QueueType.Bull) {
    throw new Error("BULLBOARD_TEST_REDIS_INDEX 必须指向一组 BullMQ 配置");
  }

  const moduleRef = await Test.createTestingModule({
    providers: [
      BullmqService,
      {
        provide: ConfigService,
        useValue: new ConfigService({
          BULLMQ_CONFIG: [{ ...config, bullPrefix: `bullboard-integration-${randomUUID()}`, queues: [] }],
        }),
      },
    ],
  }).compile();

  try {
    const service = moduleRef.get(BullmqService);
    await expect(service.loadQueueAdapters()).resolves.toEqual([]);
  } finally {
    await moduleRef.close();
  }
});
