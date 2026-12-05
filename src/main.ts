import type { ListenOptions } from "node:net";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module.js";
import { NodeAdapter, type NestNodeApplication } from "@nestjs/platform-node";
import { ConfigService } from "@nestjs/config";
import { Logger, StandardSchemaValidationPipe, VersioningType } from "@nestjs/common";
import type { EnvConfig } from "@/config/config.validate.d.js";

async function bootstrap() {
  const app = await NestFactory.create<NestNodeApplication>(AppModule, new NodeAdapter({ trustProxy: true }), {
    cors: true,
  });
  app.enableShutdownHooks();
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  const logger = new Logger(bootstrap.name);
  const configService = app.get(ConfigService<EnvConfig>);
  const port = configService.getOrThrow<number>("PORT") || 3000;
  app.enableVersioning({
    type: VersioningType.URI,
  });
  if (process.platform === "linux") {
    // NestJS 12 的类型只声明端口参数，NodeAdapter 会将监听选项传给 Node.js HTTP server。
    const listenWithOptions = app.listen.bind(app) as (
      options: ListenOptions,
    ) => ReturnType<NestNodeApplication["listen"]>;
    await listenWithOptions({ port, reusePort: true });
  } else {
    await app.listen(port);
  }
  logger.log(`🚀 Application is running on: http://localhost:${port}/`);
}
void bootstrap();
