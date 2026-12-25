// Tiêu đề tab trình duyệt.
//   Trang chính:      "Theo dõi đơn · AnaShop" / "AnaShop – Sản phẩm mọi cửa hàng…"
//   Trang của cửa hàng:   "<Tên cửa hàng> – Đặt hàng online | AnaShop"

import { useEffect } from "react";

export const TDM_DEFAULT_TITLE =
  "AnaShop – Mua sắm từ nhiều cửa hàng, giao tận nơi";

export function usePageTitle(title: string | null | undefined) {
  useEffect(() => {
    if (title) document.title = title;
  }, [title]);
}
