/** Bull Board 队列展示树分隔符。 */
export const BULL_BOARD_QUEUE_DELIMITER = "#";

/** BullMQ Redis 默认连接超时时间，单位毫秒。 */
export const BULLMQ_REDIS_CONNECT_TIMEOUT_MS = 10000;

/** BullMQ Redis 心跳间隔，单位毫秒。 */
export const BULLMQ_REDIS_PING_INTERVAL_MS = 120_000;

/** BullMQ Redis 自动发现队列时每批扫描的 key 数量。 */
export const BULLMQ_REDIS_SCAN_COUNT = 100;

/** 面板使用的队列协议，Bull 与 BullMQ 的数据结构不能混用。 */
export enum QueueType {
  Bull = "bull",
  BullMQ = "bullmq",
}
