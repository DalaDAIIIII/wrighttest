import { test, expect, Page } from '@playwright/test';

/* ================================================================
 * SauceDemo 单文件完整用例
 * 地址：https://www.saucedemo.com
 * 账号：standard_user / secret_sauce
 * ================================================================ */

const BASE_URL = 'https://www.saucedemo.com';
const USERNAME = 'standard_user';
const PASSWORD = 'secret_sauce';

/** 登录辅助：每个用例独立登录，避免 storageState 跨用例污染 */
async function login(page: Page) {
  await page.goto(BASE_URL);
  await page.locator('[data-test="username"]').fill(USERNAME);
  await page.locator('[data-test="password"]').fill(PASSWORD);
  await page.locator('[data-test="login-button"]').click();
  await expect(page).toHaveURL(/inventory\.html/);
}

/** 清空购物车（SauceDemo 没有批量清空，只能逐个移除） */
async function clearCart(page: Page) {
  await page.goto(`${BASE_URL}/cart.html`);
  const removeButtons = page.locator('button[id^="remove"]');
  while ((await removeButtons.count()) > 0) {
    await removeButtons.first().click();
  }
}

/* ================================================================
 * 用例一：完整购买流程 + 金额独立核算
 * 发现的问题：只断言“下单成功”而不核对金额，会漏掉价格/税费计算错误
 * ================================================================ */

test('完整购买流程：加购 → 结算 → 金额核算 → 完成', async ({ page }) => {
  await login(page);

  // 加购两件商品
  await page.locator('[data-test="add-to-cart-sauce-labs-backpack"]').click();
  await page.locator('[data-test="add-to-cart-sauce-labs-bike-light"]').click();

  // 独立核查：购物车角标应为 2
  await expect(page.locator('[data-test="shopping-cart-badge"]')).toHaveText('2');

  // 进入购物车
  await page.locator('[data-test="shopping-cart-link"]').click();
  await expect(page).toHaveURL(/cart\.html/);

  // 核对购物车商品数量
  const cartItems = page.locator('.cart_item');
  await expect(cartItems).toHaveCount(2);

  // 结算
  await page.locator('[data-test="checkout"]').click();
  await expect(page).toHaveURL(/checkout-step-one\.html/);

  // 填写收货信息
  await page.locator('[data-test="firstName"]').fill('Test');
  await page.locator('[data-test="lastName"]').fill('User');
  await page.locator('[data-test="postalCode"]').fill('12345');
  await page.locator('[data-test="continue"]').click();
  await expect(page).toHaveURL(/checkout-step-two\.html/);

  // 独立核算：商品小计 + 税费 = 总计
  const subtotalText = await page.locator('[data-test="subtotal-label"]').innerText();
  const taxText = await page.locator('[data-test="tax-label"]').innerText();
  const totalText = await page.locator('[data-test="total-label"]').innerText();

  const parseMoney = (s: string) => parseFloat(s.replace(/[^0-9.]/g, ''));
  const subtotal = parseMoney(subtotalText);
  const tax = parseMoney(taxText);
  const total = parseMoney(totalText);

  expect(Math.round((subtotal + tax) * 100) / 100).toBe(total);

  // 完成下单
  await page.locator('[data-test="finish"]').click();
  await expect(page).toHaveURL(/checkout-complete\.html/);
  await expect(page.locator('.complete-header')).toHaveText('Thank you for your order!');
});

/* ================================================================
 * 用例二：结算表单校验（空字段应被拦截）
 * 发现的问题：跳过校验直接填完提交，会漏掉必填项校验失效的缺陷
 * ================================================================ */

test('结算表单：空字段提交应显示对应错误提示', async ({ page }) => {
  await login(page);

  // 先加购一件商品才能进入结算
  await page.locator('[data-test="add-to-cart-sauce-labs-backpack"]').click();
  await page.locator('[data-test="shopping-cart-link"]').click();
  await page.locator('[data-test="checkout"]').click();

  // 只填姓氏和邮编，留空 First Name
  await page.locator('[data-test="lastName"]').fill('User');
  await page.locator('[data-test="postalCode"]').fill('12345');
  await page.locator('[data-test="continue"]').click();

  // 应停留在 step-one 并显示错误
  await expect(page).toHaveURL(/checkout-step-one\.html/);
  await expect(page.locator('[data-test="error"]')).toContainText('First Name is required');

  // 补填 First Name 后应能通过
  await page.locator('[data-test="firstName"]').fill('Test');
  await page.locator('[data-test="continue"]').click();
  await expect(page).toHaveURL(/checkout-step-two\.html/);
});

/* ================================================================
 * 用例三：排序功能验证（按价格从低到高）
 * 发现的问题：只检查下拉框可选，不验证排序结果，会漏掉排序逻辑失效
 * ================================================================ */

test('商品排序：价格从低到高应严格递增', async ({ page }) => {
  await login(page);

  // 选择排序方式：价格从低到高
  await page.locator('[data-test="product-sort-container"]').selectOption('lohi');

  // 读取所有商品价格
  const priceTexts = await page.locator('.inventory_item_price').allInnerTexts();
  const prices = priceTexts.map((t) => parseFloat(t.replace('$', '')));

  // 独立核查：价格序列应严格非递减
  for (let i = 1; i < prices.length; i++) {
    expect(prices[i]).toBeGreaterThanOrEqual(prices[i - 1]);
  }

  // 额外核查：第一件应是最低价商品（Sauce Labs Onesie 的价格通常最低）
  expect(prices[0]).toBe(Math.min(...prices));
});

/* ================================================================
 * 用例四：购物车移除后角标与列表同步更新
 * 发现的问题：只检查移除按钮可点，不检查角标和列表，会漏掉状态不同步
 * ================================================================ */

test('购物车移除商品后，角标与列表应同步减少', async ({ page }) => {
  await login(page);

  // 加购两件
  await page.locator('[data-test="add-to-cart-sauce-labs-backpack"]').click();
  await page.locator('[data-test="add-to-cart-sauce-labs-bike-light"]').click();
  await expect(page.locator('[data-test="shopping-cart-badge"]')).toHaveText('2');

  // 进入购物车
  await page.locator('[data-test="shopping-cart-link"]').click();
  await expect(page.locator('.cart_item')).toHaveCount(2);

  // 移除第一件
  await page.locator('button[id^="remove"]').first().click();

  // 独立核查：列表剩 1 件，角标变 1
  await expect(page.locator('.cart_item')).toHaveCount(1);
  await expect(page.locator('[data-test="shopping-cart-badge"]')).toHaveText('1');
});

/* ================================================================
 * 用例五：锁定用户登录应被拒绝
 * 发现的问题：只测正常登录，会漏掉 locked_out_user 的拦截逻辑
 * ================================================================ */

test('锁定用户登录应显示错误且无法进入商品页', async ({ page }) => {
  await page.goto(BASE_URL);

  await page.locator('[data-test="username"]').fill('locked_out_user');
  await page.locator('[data-test="password"]').fill(PASSWORD);
  await page.locator('[data-test="login-button"]').click();

  // 应停留在登录页并显示错误
  await expect(page.locator('[data-test="error"]')).toContainText('Sorry, this user has been locked out');
  await expect(page).not.toHaveURL(/inventory\.html/);
});