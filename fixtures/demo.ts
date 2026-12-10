import type { InputFile } from "../functions/core/types.ts";

function lines(...values: string[]): string {
  return values.join("\n");
}

export const DEMO_PR = {
  title: "结算链路补齐优惠券与客户通知",
  repo: "example/shop",
  number: 482,
  author: "contributor",
};

export const DEMO_FILES: InputFile[] = [
  {
    path: "src/checkout.ts",
    content: lines(
      'import { db } from "./db";',
      "",
      "export async function settleOrder(orderId: string) {",
      '  const order = await db.query("select * from orders where id = ?", [orderId]);',
      "  let total = 0;",
      "  for (const item of order.items) {",
      '    const product = await db.query("select * from products where id = ?", [item.id]);',
      '    console.log("product", product.id);',
      "    total += product.price * item.qty;",
      "  }",
      "  try {",
      "    await db.save({ orderId, total });",
      "  } catch (error) {",
      "  }",
      "  if (order.coupon == null) {",
      "    return total;",
      "  }",
      "  return total - order.coupon.discount;",
      "}",
    ),
  },
  {
    path: "src/notify.py",
    content: lines(
      "import requests",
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
    ),
  },
  {
    path: "src/utils.ts",
    content: lines(
      "export function isEmpty(value: string | null | undefined) {",
      "  // reviewlens-ignore: 临时排查，评审通过后删除",
      '  console.log("check", value);',
      "  if (value == null) {",
      "    return true;",
      "  }",
      "  return value.length === 0;",
      "}",
    ),
  },
];

export const DEMO_CHANGED_LINES: Record<string, number[]> = {
  "src/checkout.ts": [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18],
  "src/notify.py": [4, 5, 6, 7, 8, 9, 10, 11],
  "src/utils.ts": [2, 3, 4, 5, 6, 7],
};
