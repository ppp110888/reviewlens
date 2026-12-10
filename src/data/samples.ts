export interface Sample {
  id: string;
  label: string;
  path: string;
  expect: string;
  code: string;
}

export const SAMPLES: Sample[] = [
  {
    id: "ts-checkout",
    label: "TypeScript 结算链路",
    path: "src/checkout.ts",
    expect: "循环内查询、SQL 拼接、空 catch、调试日志",
    code: [
      'import { db } from "./db";',
      "",
      "export async function settleOrder(orderId: string) {",
      '  const order = await db.query("select * from orders where id = ?", [orderId]);',
      "  let total = 0;",
      "  for (const item of order.items) {",
      '    const product = await db.query("select * from products where id = " + item.id);',
      '    console.log("product", product.id);',
      "    total += product.price * item.qty;",
      "  }",
      "  try {",
      "    await db.save({ orderId, total });",
      "  } catch (error) {",
      "  }",
      "  return total;",
      "}",
    ].join("\n"),
  },
  {
    id: "py-notify",
    label: "Python 通知脚本",
    path: "src/notify.py",
    expect: "循环内请求、f-string SQL、except pass",
    code: [
      "import requests",
      "",
      "",
      "def notify_customers(cursor, rows):",
      "    for row in rows:",
      '        requests.post("https://hooks.example.com/notify", json={"id": row[0]})',
      '    cursor.execute(f"select * from audit where batch = {rows[0][0]}")',
      "    try:",
      '        cursor.execute("insert into audit values (?)", (rows[0][0],))',
      "    except Exception:",
      "        pass",
      "    return len(rows)",
    ].join("\n"),
  },
  {
    id: "ts-ignore",
    label: "显式忽略",
    path: "src/utils.ts",
    expect: "reviewlens-ignore 生效，意见进入被抑制列表",
    code: [
      "export function isEmpty(value: string | null | undefined) {",
      "  // reviewlens-ignore: 临时排查，评审通过后删除",
      '  console.log("check", value);',
      "  if (value == null) {",
      "    return true;",
      "  }",
      "  return value.length === 0;",
      "}",
    ].join("\n"),
  },
  {
    id: "ts-clean",
    label: "干净文件",
    path: "src/chunk.ts",
    expect: "应产出 0 条意见",
    code: [
      "export function chunk<T>(items: T[], size: number): T[][] {",
      "  if (size <= 0) {",
      '    throw new RangeError("size 必须为正整数");',
      "  }",
      "  const chunks: T[][] = [];",
      "  for (let index = 0; index < items.length; index += size) {",
      "    chunks.push(items.slice(index, index + size));",
      "  }",
      "  return chunks;",
      "}",
    ].join("\n"),
  },
];
