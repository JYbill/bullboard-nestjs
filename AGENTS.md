# 技术栈

- 运行时与语言：Node.js、TypeScript 6、NestJS 12，TypeScript 模块配置遵循 `tsconfig.json` 的 `NodeNext`。
- HTTP 与管理界面：`@nestjs/platform-node` 提供外层 HTTP 服务，Bull Board 通过 `@bull-board/api` 和 `@bull-board/express` 挂载。
- 队列与缓存连接：BullMQ 6、ioredis 6，Redis 连接和队列定义通过配置装配。
- 配置与校验：`@nestjs/config`、Zod 4、NestJS Standard Schema。
- 测试与质量工具：Vitest、unplugin-swc、Supertest、Oxlint、Oxfmt。
- 包管理与构建：pnpm、Nest CLI，Docker 构建入口只在明确要求时使用。

# 常用命令

编辑代码后优先做局部验证，只检查、格式化、测试本次修改相关的少量文件；需要整组验证时再运行全量命令。

```bash
# 代码检查 / 格式化
pnpm exec oxlint --config oxlint.config.ts "src/path/to/file.ts" --fix
pnpm exec oxfmt "src/path/to/file.ts"

# 测试
pnpm exec vitest run src/path/to/file.spec.ts
pnpm exec vitest run src/path/to/file.integration-spec.ts
pnpm exec vitest run test/app.e2e-spec.ts

# 全量或整组验证
pnpm build
pnpm lint
pnpm format
pnpm test
pnpm test:e2e
```

# 测试要求

## `*.spec.ts`

- 单元测试。
- 只测试纯代码逻辑、Schema、工具函数、service 分支。
- 不访问真实数据库，不访问外部服务。

## `*.integration-spec.ts`

- 集成测试。
- 允许依赖环境变量访问真实外部服务。
- 默认只读，避免污染共享环境。
- 适合测试数据库、Redis、网络请求等。
- 禁止对外部依赖进行 mock，必须使用真实数据。

## `*.e2e-spec.ts`

- 端到端测试。
- 通过 HTTP 接口测试完整链路。
- 使用专门的测试数据库或测试 schema。
- 每轮测试前准备 seed 数据，测试后清理或重建。
- 可以测试 CRUD，但重点是关键业务流程，而不是所有 CRUD 细节。
- e2e 测试文件专门放在 `test/` 目录内。

由于目前基础设施没有实现种子环境，新增模块、文件都应该有对应的 `*.spec.ts` 和 `*.integration-spec.ts`，这两个文件放在源码同级目录。

# TypeScript 文件位置与规则

- 应用源码 `.ts` 文件放在 `src/` 下；e2e 测试放在 `test/` 下；项目根目录只放 `vitest.config.ts`、`oxlint.config.ts`、`oxfmt.config.ts` 这类工具配置文件，不放业务源码。
- 新增源码文件时，同级目录补对应的 `*.spec.ts` 和 `*.integration-spec.ts`；`*.e2e-spec.ts` 只放在 `test/` 目录内。
- 全局通用类型声明放在 `types/` 下，并通过 `@type/*` 导入。
- 只服务某个源码文件的 `type` / `interface` 放到源码同层的 `源码名.d.ts` 文件中，例如 `bullmq.config.ts` 对应 `bullmq.config.d.ts`。
- 不使用 `*.types.d.ts` 这类额外命名；类型文件名要直接跟随对应源码文件名。
- TypeScript 模块遵循 `NodeNext` 和 `verbatimModuleSyntax`；类型只参与编译时使用 `import type`，不要新增 CommonJS 风格的 `require` / `module.exports`。
- 同层文件或同层目录内导入允许使用 `./xxx`；跨上层或下层目录导入必须使用 `tsconfig.json` 中已配置的路径别名：`@/*` 对应 `src/*`，`@type/*` 对应 `types/*`，`@test/*` 对应 `test/*`。
- 合并来自同一路径的 `import` 和 `import type`，不要拆成两条导入。
- 精确修复 TypeScript 类型问题。不要使用 `any`、`unknown`、`as any`、`as unknown as ...` 掩盖类型问题；通过补齐参数类型、返回值类型、配置类型、请求/响应类型、类型守卫或更准确的类型定义解决。

# 代码组织与 NestJS 约定

- Controller 保持薄层，只负责参数接收、鉴权入口和响应组装；业务判断放在 service 或明确的逻辑层。
- 写操作放在 `*-modify.ts`，读操作放在 `*-query.ts`，共享可复用能力保留在 common service 文件中；只有编排逻辑确实 substantial 时才移入 `logic/`。
- 请求校验使用 Zod Schema 和全局 `StandardSchemaValidationPipe`；需要校验的 `@Body()`、`@Query()`、`@Param()`、`@RawBody()` 参数必须显式传入 `{ schema }`。
- Schema 放在对应模块的 `*.schema.ts`；输入和输出类型使用 `z.infer<typeof schema>` 推导，不重复维护 class DTO 或 interface。
- 输入转换使用 `z.coerce.*` 或 `z.preprocess()` 显式表达；`z.object()` 默认剔除未知字段，必须拒绝未知字段时使用 `z.strictObject()`。
- 环境变量通过 Zod 和 `ConfigModule.forRoot({ validationSchema })` 在启动阶段校验，配置类型从 Schema 推导；不新增 `class-validator`、`class-transformer` 或 `@nestjs/mapped-types`。
- 只有接口响应确实需要运行时裁剪或校验时，才使用 `StandardSchemaSerializerInterceptor` 和 `@SerializeOptions({ schema })`。
- 导出的函数和每个 `static` 类方法上方都要添加 `/** ... */` JSDoc。
- 对不明显的业务逻辑添加简短行内注释；不要解释语法本身。
- 禁止新增业务魔法数字。状态值、类型值、开关值、任务值等先抽到语义明确的 `enum/**` 后再使用。
- 避免过度封装。不要为了形式整洁抽取只有四行左右、没有复用价值或业务语义的小函数。
- SQL 别名使用完整或清晰有意义的单词，不要新增 `stc`、`ct` 这类难读缩写。

# 标准文档

`docs/spec/` 用于存放项目标准文档。新增或调整标准文档时，需要同步维护 `docs/spec/index.md`。
