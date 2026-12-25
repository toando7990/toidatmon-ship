// CreateOrder page — Đặt hàng.
// Flow: chọn địa chỉ nhận hàng (BẮT BUỘC, từ danh sách đã lưu — xem
//       DeliveryAddressSelector.tsx) → app tự chọn cửa hàng gần nhất
//       (lib/geo.ts) → chọn sản phẩm (MenuPicker) → hồ sơ khách hàng (tự điền
//       từ "Thông tin của bạn", xem Profile.tsx — không nhập lại trong giỏ)
//       → đặt đơn (VPS /order/create).
// Theme: bọc trong .bbh-order-theme (nay dùng chung token thương hiệu đỏ gạch / lime, xem index.css).
// UI tiếng Việt. Mobile-first.
//
// TÁI CẤU TRÚC (Phần 3/6): trước đây khách tự chọn cửa hàng (dropdown) và
// tự đặt tài xế bằng app ngoài (không qua hệ thống này) nên KHÔNG cần
// nhập địa chỉ giao hàng/tính phí ship. Giờ app tự động đặt tài xế
// (Lalamove — Phần 4-6), cần địa chỉ nhận hàng THẬT của khách để tính
// khoảng cách/phí ship/thời gian giao — BẮT BUỘC chọn 1 địa chỉ đã lưu
// trước khi đặt hàng. Tổng tiền hiển thị = giá hàng (đã gồm VAT) + phí
// ship (Phần 4, hiện chưa tính — chỉ hiện giá hàng).
//
// Chỉ tạo đơn qua POST /order/create (VPS worker) — KHÔNG tạo QR tại thời điểm
// đặt đơn. QR thanh toán được tạo theo yêu cầu ở trang theo dõi đơn
// (POST /order/:id/qr). Sau khi tạo đơn thành công, chuyển khách sang
// "Theo dõi đơn" (/track/$orderId).

import { StateScreen } from "@/components/AppStates";
import type { CustomerFormValues } from "@/components/CustomerForm";
import { DeliveryAddressSelector } from "@/components/DeliveryAddressSelector";
import { MenuPicker } from "@/components/MenuPicker";
import { NearestRestaurantDisplay } from "@/components/NearestRestaurantDisplay";
import { PromoMarquee } from "@/components/PromoMarquee";
import { PromotionBanner } from "@/components/PromotionBanner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useCartDiscounts } from "@/hooks/useCartDiscounts";
import { useOpenCountdown } from "@/hooks/useOpenCountdown";
import {
  useGetStoreHours,
  useIsStoreOpen,
  useItemImage,
  useMenus,
  useRestaurantStatusMap,
  useRestaurants,
  useSoldOutToday,
  useTenantId,
} from "@/hooks/useQueries";
import { useTenant } from "@/hooks/useTenant";
import { findNearest } from "@/lib/geo";
import { getOrCreateGuestEmail } from "@/lib/guest-identity";
import { recordMyOrder } from "@/lib/my-orders";
import { takeCartHandoff } from "@/lib/platform-feed";
import { statusText } from "@/lib/restaurant-ops";
import { imageBytesToDataUrl } from "@/lib/utils";
import { getVerifiedEmail } from "@/lib/verification-storage";
import {
  create as vpsCreate,
  getCustomer as vpsGetCustomer,
  quote as vpsQuote,
} from "@/lib/vps-client";
import type {
  CreateOrderPayload,
  CustomerAddress,
  MenuItem,
  Restaurant,
} from "@/types";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  Clock,
  Loader2,
  Receipt,
  RefreshCw,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  User,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

function formatVnd(value: number): string {
  return new Intl.NumberFormat("vi-VN", {
    style: "currency",
    currency: "VND",
    maximumFractionDigits: 0,
  }).format(value);
}

// "YYYYMMDD" -> "DD/MM/YYYY", dùng để hiện hạn dùng phiếu giảm giá.
function formatVoucherDate(yyyymmdd: string): string {
  if (yyyymmdd.length !== 8) return yyyymmdd;
  return `${yyyymmdd.slice(6, 8)}/${yyyymmdd.slice(4, 6)}/${yyyymmdd.slice(0, 4)}`;
}

const EMPTY_CUSTOMER: CustomerFormValues = {
  cusName: "",
  cusPhone: "",
  cusAddress: "",
  cusTaxCode: "",
  receiverEmail: "",
};

// Ảnh thu nhỏ cho từng dòng trong giỏ hàng — giúp khách nhận diện sản phẩm nhanh
// hơn khi xem lại giỏ trước khi đặt. Sản phẩm dụng cụ (không có ảnh) hiện icon mặc định.
// Ảnh lấy RIÊNG qua getItemImage(itemId) — item.image từ danh sách menu luôn
// rỗng (tránh vượt giới hạn kích thước phản hồi IC 3MB).
function CartLineThumbnail({ item }: { item: MenuItem }) {
  const { data: imageBytes } = useItemImage(item.itemId);
  const imageUrl = useMemo(() => imageBytesToDataUrl(imageBytes), [imageBytes]);

  useEffect(() => {
    return () => {
      if (imageUrl) URL.revokeObjectURL(imageUrl);
    };
  }, [imageUrl]);

  return (
    <div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-muted">
      {imageUrl ? (
        <img
          src={imageUrl}
          alt=""
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover"
          onError={(e) => {
            (e.currentTarget as HTMLImageElement).style.display = "none";
          }}
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-muted-foreground">
          <ShoppingBag className="h-4 w-4" aria-hidden="true" />
        </div>
      )}
    </div>
  );
}

export default function CreateOrder() {
  const navigate = useNavigate();
  // Partner hiện tại — gửi kèm mọi lời gọi VPS (quote/create) để đơn được
  // gắn đúng đối tác phía VPS (xem lib/vps-client.ts).
  const tenantId = useTenantId();
  const { data: restaurants, isLoading: restaurantsLoading } = useRestaurants();
  // Chỉ hiện cửa hàng ĐANG BẬT hiển thị (admin tự ẩn/hiện ở
  // /admin/restaurants) trong dropdown chọn cửa hàng — PHÁT HIỆN khi điều
  // tra báo lỗi "bật/tắt hiển thị không có tác dụng": trước đây dropdown
  // này truyền THẲNG mảng restaurants chưa lọc, khiến nút ẩn/hiện của
  // admin hoàn toàn không có tác dụng gì với khách hàng (dù đã ẩn, khách
  // vẫn chọn được và đặt đơn bình thường). Vẫn giữ `restaurants` (chưa
  // lọc) cho selectedRestaurant bên dưới — để nếu khách ĐÃ chọn 1 nhà
  // hàng trước khi nó bị ẩn, chi tiết vẫn tra cứu được bình thường, không
  // vỡ giao diện.
  const visibleRestaurants = (restaurants ?? []).filter((r) => r.visible);
  // A1: trạng thái mở/đóng cửa hàng (toàn cục). data===false → cửa hàng đang
  // đóng → chặn đặt đơn và hiện màn hình chờ thay vì cho phép chọn sản phẩm.
  const { data: storeOpen } = useIsStoreOpen();
  const storeClosed = storeOpen === false;
  const { data: storeHours } = useGetStoreHours();
  const openHourNum = storeHours ? Number(storeHours.openHour) : undefined;
  const openMinuteNum = storeHours ? Number(storeHours.openMinute) : undefined;
  const { formatted: countdownText } = useOpenCountdown(
    storeClosed ? openHourNum : undefined,
    storeClosed ? openMinuteNum : undefined,
  );

  const [restaurantId, setRestaurantId] = useState<string>("");
  // Địa chỉ nhận hàng khách đã chọn (BẮT BUỘC — Phần 3/6 tái cấu trúc đặt
  // sản phẩm từ xa) — quyết định cửa hàng gần nhất VÀ được dùng làm cusAddress
  // khi submit thay vì khách gõ tay như trước.
  const [verifiedEmail] = useState<string | null>(() => {
    const v = getVerifiedEmail();
    return v ? v.email : null;
  });
  // Email "ngầm định" riêng cho trình duyệt này — dùng khi khách CHƯA xác
  // thực email thật, để vẫn có 1 định danh ổn định cho hồ sơ + khuyến mại
  // (xem lib/guest-identity.ts). Khách KHÔNG bao giờ thấy/nhập email này.
  const [guestEmail] = useState<string>(() => getOrCreateGuestEmail());
  // Email dùng để gửi lên VPS (receiverEmail, KM, hồ sơ) — ưu tiên email
  // thật đã xác thực, không thì dùng email ngầm định. LUÔN có giá trị,
  // khách không còn bị chặn đặt đơn vì "chưa có email" nữa.
  const identityEmail = verifiedEmail ?? guestEmail;
  const [selectedAddress, setSelectedAddress] =
    useState<CustomerAddress | null>(null);
  // Cửa hàng yêu thích của khách (Profile.tsx) — "" nếu chưa chọn. Ưu
  // tiên chọn cửa hàng này khi đặt hàng từ xa, thay cho tự động chọn gần
  // nhất — chỉ áp dụng nếu cửa hàng đó vẫn đang hiển thị (visible=true),
  // xem logic selectedRestaurant bên dưới.
  const [favoriteRestaurantId, setFavoriteRestaurantId] = useState("");
  // Menu dùng chung cho toàn bộ chuỗi cửa hàng — hiện ngay từ đầu, không phụ thuộc
  // vào việc đã chọn cửa hàng hay chưa. Chỉ chặn ở bước THÊM SẢN PHẨM (xem handleQuantityChange).
  const {
    data: menuAll,
    isLoading: menuLoading,
    isError: menuError,
    refetch: refetchMenu,
  } = useMenus();
  // Ẩn sản phẩm chủ cửa hàng/nhân viên báo "Hết hôm nay" (trang /quan-ly).
  const { data: soldOutToday } = useSoldOutToday(restaurantId);
  const menu = useMemo(() => {
    if (!menuAll || !soldOutToday?.length) return menuAll;
    const sold = new Set(soldOutToday);
    return menuAll.filter((m) => !sold.has(m.itemId));
  }, [menuAll, soldOutToday]);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [customer, setCustomer] = useState<CustomerFormValues>(EMPTY_CUSTOMER);
  const [submitting, setSubmitting] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);

  // Giỏ chuyển từ trang chủ nhiều cửa hàng (PlatformHome) sang cửa hàng này: nạp
  // một lần khi đã có danh mục sản phẩm, chỉ giữ sản phẩm còn bán, rồi mở giỏ để thanh toán.
  const currentTenant = useTenant().tenant;
  const tenantSlug = currentTenant?.slug ?? "";
  const handoffDone = useRef(false);
  useEffect(() => {
    if (handoffDone.current || !tenantSlug || !menu || menu.length === 0)
      return;
    handoffDone.current = true;
    const items = takeCartHandoff(tenantSlug);
    if (!items) return;
    const next: Record<string, number> = {};
    for (const [id, qty] of Object.entries(items)) {
      if (qty > 0 && menu.some((m) => m.itemId === id && m.visible))
        next[id] = qty;
    }
    if (Object.keys(next).length === 0) return;
    setCart(next);
    setCartOpen(true);
    toast.success("Đã chuyển giỏ hàng — chọn địa chỉ nhận rồi đặt hàng.");
  }, [tenantSlug, menu]);

  // Gợi ý gọi thêm — hiện 1 lần khi khách thêm sản phẩm đầu tiên vào giỏ.
  const [upsellItems, setUpsellItems] = useState<MenuItem[]>([]);

  const selectedRestaurant: Restaurant | undefined = restaurants?.find(
    (r) => r.restaurantId === restaurantId,
  );

  const cartLines = useMemo(() => {
    if (!menu) return [];
    return menu
      .filter((m) => (cart[m.itemId] ?? 0) > 0)
      .map((m) => ({ item: m, quantity: cart[m.itemId] }));
  }, [menu, cart]);

  // A1: Sản phẩm dụng cụ 'Dụng cụ đựng đồ ăn' (danh mục 'Khác') là sản phẩm thật trong
  // menu, được thêm tự động vào giỏ như sản phẩm hàng bình thường (KHÔNG gọi là phí).
  // Đây là trạng thái DERIVED — tính lại mỗi khi giỏ thay đổi, không persist riêng.
  //   - mainDishLines: các dòng sản phẩm chính (category === 'Món chính').
  //   - utensilQty = tổng số lượng sản phẩm chính trong giỏ.
  //   - utensilLine: nếu sản phẩm dụng cụ tồn tại trong menu VÀ utensilQty > 0 thì thêm
  //     như một dòng bình thường { item, quantity: utensilQty }.
  // Khi xoá hết hàng chính → utensilQty = 0 → dòng dụng cụ tự biến mất.
  // Khi giảm số lượng sản phẩm chính → utensilQty giảm theo.
  const mainDishLines = useMemo(
    () => cartLines.filter((l) => l.item.category === "Món chính"),
    [cartLines],
  );

  const utensilItem = useMemo(
    () =>
      menu?.find(
        (m) => m.category === "Khác" && m.name === "Dụng cụ đựng đồ ăn",
      ),
    [menu],
  );

  const utensilQty = useMemo(
    () => mainDishLines.reduce((sum, l) => sum + l.quantity, 0),
    [mainDishLines],
  );

  const utensilLine = useMemo(() => {
    if (!utensilItem || utensilQty <= 0) return null;
    return { item: utensilItem, quantity: utensilQty };
  }, [utensilItem, utensilQty]);

  // Các dòng hiển thị trong giỏ (và gửi lên VPS): sản phẩm đã chọn + dòng dụng cụ.
  const displayCartLines = useMemo(() => {
    if (!utensilLine) return cartLines;
    return [...cartLines, utensilLine];
  }, [cartLines, utensilLine]);

  const itemsTotal = useMemo(
    () =>
      displayCartLines.reduce(
        (sum, l) => sum + Number(l.item.price) * l.quantity,
        0,
      ),
    [displayCartLines],
  );

  const itemCount = useMemo(
    () => displayCartLines.reduce((sum, l) => sum + l.quantity, 0),
    [displayCartLines],
  );

  // Hồ sơ khách hàng (Họ tên + SĐT) — email KHÔNG còn là điều kiện ở đây
  // nữa (identityEmail luôn có sẵn, xác thực hay chưa), khách mới chỉ cần
  // điền Họ tên + SĐT ngay trong giỏ hàng (không cần rời trang), khách đã
  // xác thực vẫn dùng hồ sơ đã lưu ở "Thông tin của bạn" (/profile) như cũ.
  const profileComplete = Boolean(
    customer.cusName.trim() && customer.cusPhone.trim(),
  );
  // useCallback: giữ tham chiếu hàm ổn định giữa các lần render để MenuPicker/
  // MenuCard (React.memo) không phải re-render toàn bộ danh sách sản phẩm mỗi khi
  // component cha render lại (ví dụ khi gõ vào ô thông tin khách hàng).
  const handleQuantityChange = useCallback(
    (itemId: string, delta: number) => {
      // Chưa chọn cửa hàng → chặn thêm sản phẩm, nhắc khách chọn cửa hàng trước (bước 1).
      if (delta > 0 && !restaurantId) {
        toast.error("Vui lòng chọn cửa hàng trước khi thêm sản phẩm.");
        document
          .querySelector('[data-ocid="create_order.restaurant_card"]')
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }

      const prevQty = cart[itemId] ?? 0;

      setCart((prev) => {
        const next = Math.max(0, (prev[itemId] ?? 0) + delta);
        const copy = { ...prev };
        if (next === 0) delete copy[itemId];
        else copy[itemId] = next;
        return copy;
      });

      // Mỗi lần thêm SẢN PHẨM CHÍNH mới (chưa có trong giỏ trước đó) → gợi ý sản phẩm phụ.
      // Lặp lại cho từng sản phẩm chính khác nhau, không giới hạn 1 lần/phiên.
      if (delta > 0 && prevQty === 0 && menu) {
        const addedItem = menu.find((m) => m.itemId === itemId);
        if (addedItem?.category === "Món chính") {
          const suggestions = menu
            .filter(
              (m) =>
                m.visible &&
                m.category === "Món phụ" &&
                (cart[m.itemId] ?? 0) === 0,
            )
            .slice(0, 5);
          if (suggestions.length > 0) {
            setUpsellItems(suggestions);
          }
        }
      }
    },
    [restaurantId, cart, menu],
  );

  // Tự động điền thông tin khách từ identityEmail (email đã xác thực HOẶC
  // email ngầm định của khách mới — luôn có giá trị). Gọi VPS GET
  // /customers/:email để lấy tên + số điện thoại đã lưu từ lần đặt trước
  // (nếu có) và điền vào form — áp dụng cho CẢ khách mới lẫn khách đã xác
  // thực, giúp lần đặt tiếp theo nhanh hơn dù chưa từng xác thực email.
  useEffect(() => {
    let cancelled = false;

    setCustomer((prev) => ({
      ...prev,
      receiverEmail: identityEmail,
    }));

    vpsGetCustomer(identityEmail)
      .then((customer) => {
        if (cancelled || !customer) return;
        setCustomer((prev) => ({
          ...prev,
          cusName: customer.name || prev.cusName,
          cusPhone: customer.phone || prev.cusPhone,
        }));
        setFavoriteRestaurantId(customer.favoriteRestaurantId || "");
      })
      .catch(() => {
        // Không tìm thấy khách (404) hoặc lỗi mạng — bỏ qua, khách tự nhập.
      });

    return () => {
      cancelled = true;
    };
  }, [identityEmail]);

  // App tự chọn cửa hàng gần nhất theo địa chỉ nhận hàng khách đã chọn —
  // khách KHÔNG còn tự chọn cửa hàng (bỏ handleRestaurantChange cũ, vốn
  // chỉ dùng khi RestaurantSelect còn là dropdown cho khách chọn tay).
  // Giai đoạn 3: bỏ qua cửa hàng đang tạm nghỉ / ngoài giờ khi tự chọn.
  const { data: statusMap } = useRestaurantStatusMap();
  const acceptsOrders = (r: Restaurant) => {
    const st = statusMap?.get(r.restaurantId);
    return !st || st.state === "open";
  };
  const openRestaurants = visibleRestaurants.filter(acceptsOrders);
  const nearestRestaurant = selectedAddress
    ? findNearest(openRestaurants, selectedAddress.lat, selectedAddress.lng)
    : null;
  const nearestAny = selectedAddress
    ? findNearest(visibleRestaurants, selectedAddress.lat, selectedAddress.lng)
    : null;
  // Cửa hàng yêu thích ƯU TIÊN hơn cửa hàng gần nhất — chỉ áp dụng khi
  // cửa hàng đó vẫn đang hiển thị (không bị ẩn/xoá sau khi khách chọn
  // làm yêu thích). Không hợp lệ (đã ẩn, hoặc chưa chọn) → dùng lại nhà
  // hàng gần nhất như hành vi cũ.
  const favoriteAny = favoriteRestaurantId
    ? (visibleRestaurants.find(
        (r) => r.restaurantId === favoriteRestaurantId,
      ) ?? null)
    : null;
  const favoriteRestaurant =
    favoriteAny && acceptsOrders(favoriteAny) ? favoriteAny : null;
  // Cửa hàng khách thường đặt (yêu thích / gần nhất) đang không nhận đơn.
  const skipped =
    favoriteAny && !favoriteRestaurant
      ? favoriteAny
      : !favoriteAny && nearestAny && !acceptsOrders(nearestAny)
        ? nearestAny
        : null;
  const closedNotice = skipped
    ? `${skipped.name}: ${statusText(statusMap?.get(skipped.restaurantId)).toLowerCase()}${
        nearestRestaurant ? " — đơn này do cửa hàng đang mở gần nhất làm" : ""
      }`
    : null;
  const orderRestaurant = favoriteRestaurant ?? nearestRestaurant;
  // Cửa hàng gần nhất khác cửa hàng yêu thích đang chọn — hiển thị gợi ý
  // đổi cho khách biết có lựa chọn khác gần hơn (không tự động đổi).
  const nearestIsDifferentFromFavorite =
    !!favoriteRestaurant &&
    !!nearestRestaurant &&
    nearestRestaurant.restaurantId !== favoriteRestaurant.restaurantId;

  // biome-ignore lint/correctness/useExhaustiveDependencies: chỉ cần chạy lại khi id cửa hàng đã chọn đổi, không cần theo dõi cả object
  useEffect(() => {
    if (orderRestaurant && orderRestaurant.restaurantId !== restaurantId) {
      setRestaurantId(orderRestaurant.restaurantId);
      // Đổi cửa hàng (VD khách đổi địa chỉ sang khu vực khác) → xoá giỏ
      // hàng cũ, cùng hành vi đã có khi khách tự đổi cửa hàng trước đây.
      setCart({});
      setUpsellItems([]);
    }
  }, [orderRestaurant?.restaurantId]);

  // Phí ship + thời gian giao dự kiến — gọi Lalamove "Get Quotation" qua
  // VPS (POST /quote). CHỈ gọi khi đổi cửa hàng/địa chỉ (Kế hoạch A) —
  // KHÔNG gọi lại khi khách chỉ thêm/bớt sản phẩm, vì phí ship/thời gian giao
  // chỉ phụ thuộc khoảng cách 2 điểm, không phụ thuộc số sản phẩm trong giỏ.
  // Dùng hasItems (boolean) làm dependency thay vì cả mảng displayCartLines
  // — mảng đổi reference mỗi lần đổi SỐ LƯỢNG sản phẩm (dù restaurantId/địa chỉ
  // không đổi), còn boolean chỉ đổi giá trị khi giỏ hàng chuyển trạng thái
  // rỗng ⇄ có sản phẩm — đúng ý "tính ngay khi có địa chỉ + cửa hàng hợp lệ lần
  // đầu, và tính lại khi có thay đổi địa chỉ + cửa hàng hợp lệ lần sau".
  const [shipQuote, setShipQuote] = useState<{
    shippingFee: number;
    estimatedDeliveryMinutes: number;
    lalamoveQuotationId: string;
    lalamovePickupStopId: string;
    lalamoveDropStopId: string;
  } | null>(null);
  const [shipQuoteLoading, setShipQuoteLoading] = useState(false);
  // Đọc giỏ hàng MỚI NHẤT tại thời điểm gọi quote, không làm effect chạy
  // lại mỗi khi giỏ hàng đổi (xem giải thích ở trên).
  const displayCartLinesRef = useRef(displayCartLines);
  useEffect(() => {
    displayCartLinesRef.current = displayCartLines;
  }, [displayCartLines]);
  const hasItemsInCart = displayCartLines.length > 0;

  // biome-ignore lint/correctness/useExhaustiveDependencies: orderRestaurant là object mới mỗi lần render — chỉ cần theo dõi id/address cụ thể + hasItemsInCart (boolean) ở dependency list bên dưới
  useEffect(() => {
    if (!orderRestaurant || !selectedAddress || !hasItemsInCart) {
      // Giỏ hàng tạm thời rỗng (khách vừa xoá hết hàng) mà cửa hàng/địa chỉ
      // không đổi — giữ nguyên kết quả cũ thay vì xoá, đỡ phải tính lại
      // ngay khi khách thêm sản phẩm trở lại (vẫn cùng 2 điểm, số vẫn đúng).
      if (!orderRestaurant || !selectedAddress) setShipQuote(null);
      return;
    }
    let cancelled = false;
    setShipQuoteLoading(true);
    const timer = setTimeout(() => {
      vpsQuote(
        {
          restaurantId: orderRestaurant.restaurantId,
          pickupAddress: orderRestaurant.address,
          dropAddress: selectedAddress.address,
          dropLat: selectedAddress.lat,
          dropLng: selectedAddress.lng,
          items: displayCartLinesRef.current.map((l) => ({
            itemId: l.item.itemId,
            name: l.item.name,
            quantity: l.quantity,
          })),
        },
        tenantId,
      )
        .then((res) => {
          if (cancelled) return;
          setShipQuote({
            shippingFee: res.shippingFee,
            estimatedDeliveryMinutes: res.estimatedDeliveryMinutes,
            lalamoveQuotationId: res.ahamoveOrderId,
            lalamovePickupStopId: res.lalamovePickupStopId,
            lalamoveDropStopId: res.lalamoveDropStopId,
          });
        })
        .catch((err) => {
          if (cancelled) return;
          console.warn("Không lấy được báo giá vận chuyển:", err);
          setShipQuote(null);
        })
        .finally(() => {
          if (!cancelled) setShipQuoteLoading(false);
        });
    }, 500);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    orderRestaurant?.restaurantId,
    orderRestaurant?.address,
    selectedAddress,
    hasItemsInCart,
    tenantId,
  ]);

  async function handleSubmit() {
    if (storeClosed) {
      toast.error("Ngoài giờ mở cửa — vui lòng quay lại sau.");
      return;
    }
    if (!profileComplete) {
      toast.error('Vui lòng hoàn thành "Thông tin của bạn" trước khi đặt đơn.');
      return;
    }
    // BẮT BUỘC chọn địa chỉ nhận hàng (Phần 3/6 tái cấu trúc đặt hàng từ
    // xa) — không còn cho khách gõ tay/bỏ trống như trước.
    if (!selectedAddress) {
      toast.error("Vui lòng chọn địa chỉ nhận hàng trước khi đặt đơn.");
      return;
    }
    if (!restaurantId || cartLines.length === 0) {
      toast.error("Vui lòng chọn cửa hàng và ít nhất một sản phẩm.");
      return;
    }
    // A1: Đơn chỉ hợp lệ khi giỏ có ít nhất 1 sản phẩm chính. Nếu không có sản phẩm chính
    // (chỉ còn sản phẩm dụng cụ hoặc giỏ trống) thì chặn đặt đơn với thông báo thân
    // thiện bằng tiếng Việt — không hiện mã lỗi kỹ thuật.
    if (mainDishLines.length === 0) {
      toast.error("Vui lòng chọn ít nhất một sản phẩm chính để đặt đơn.");
      return;
    }

    setSubmitting(true);
    try {
      // Lấy lại báo giá Lalamove MỚI NHẤT ngay trước khi tạo đơn thật —
      // BUG THẬT NGHIÊM TRỌNG đã sửa: quotation Lalamove chỉ có hiệu lực
      // khoảng 5 phút kể từ lúc gọi. Từ Kế hoạch A (chỉ gọi /quote 1 lần
      // khi đổi địa chỉ/cửa hàng, KHÔNG gọi lại khi chọn sản phẩm), nếu khách
      // dành nhiều thời gian chọn sản phẩm/điền thông tin trước khi bấm đặt
      // đơn, shipQuote đang giữ có thể đã hết hạn — placeOrder() ở VPS
      // sẽ thất bại (Lalamove từ chối quotationId hết hạn), khiến tài
      // xế KHÔNG được gọi tự động dù mọi thứ khác đều đúng. Gọi lại
      // NGAY LÚC NÀY (không debounce, đồng bộ với việc tạo đơn) đảm bảo
      // quotationId luôn mới nhất có thể — nếu lần gọi lại này thất bại
      // (VD mạng lỗi tạm thời), vẫn dùng shipQuote cũ làm dự phòng thay
      // vì chặn hẳn việc đặt đơn.
      let freshShipQuote = shipQuote;
      if (orderRestaurant && selectedAddress) {
        try {
          const res = await vpsQuote(
            {
              restaurantId: orderRestaurant.restaurantId,
              pickupAddress: orderRestaurant.address,
              dropAddress: selectedAddress.address,
              dropLat: selectedAddress.lat,
              dropLng: selectedAddress.lng,
              items: displayCartLines.map((l) => ({
                itemId: l.item.itemId,
                name: l.item.name,
                quantity: l.quantity,
              })),
            },
            tenantId,
          );
          freshShipQuote = {
            shippingFee: res.shippingFee,
            estimatedDeliveryMinutes: res.estimatedDeliveryMinutes,
            lalamoveQuotationId: res.ahamoveOrderId,
            lalamovePickupStopId: res.lalamovePickupStopId,
            lalamoveDropStopId: res.lalamoveDropStopId,
          };
        } catch (err) {
          console.warn(
            "Không lấy lại được báo giá mới trước khi đặt đơn, dùng báo giá cũ:",
            err,
          );
        }
      }

      const payload: CreateOrderPayload = {
        restaurantId,
        pickupAddress: selectedRestaurant!.address,
        cusName: customer.cusName.trim(),
        cusPhone: customer.cusPhone.trim(),
        // Địa chỉ nhận hàng — từ danh sách địa chỉ đã lưu (bắt buộc chọn,
        // đã kiểm tra ở trên), KHÔNG còn gõ tay trong form như trước.
        cusAddress: selectedAddress.address,
        cusTaxCode: customer.cusTaxCode.trim(),
        receiverEmail: identityEmail,
        items: displayCartLines.map((l) => ({
          itemId: l.item.itemId,
          name: l.item.name,
          quantity: l.quantity,
          price: Number(l.item.price),
          vatRate: Number(l.item.vatRate),
          unitName: l.item.unitName,
        })),
        // Phí ship + mã báo giá Lalamove (Phần 4/6) — VPS lưu lại để
        // tham khảo/báo cáo, KHÔNG cộng vào amount (QR khách/tài xế
        // thanh toán vẫn chỉ là tiền hàng, xem routes/create.js). Có
        // thể chưa có (VD Lalamove tạm lỗi lúc đặt) — gửi 0/"" khi đó,
        // VPS tự fallback, không chặn đặt hàng.
        shippingFee: freshShipQuote?.shippingFee ?? 0,
        ahamoveOrderId: freshShipQuote?.lalamoveQuotationId ?? "",
        lalamovePickupStopId: freshShipQuote?.lalamovePickupStopId,
        lalamoveDropStopId: freshShipQuote?.lalamoveDropStopId,
        // Toạ độ khách — VPS đặt tài xế Lalamove/Ahamove (và đặt lại
        // bằng hãng kia nếu quá lâu chưa có tài xế).
        ...(selectedAddress
          ? { dropLat: selectedAddress.lat, dropLng: selectedAddress.lng }
          : {}),
        ...(cartDiscounts.selectedVoucherCode
          ? { voucherCode: cartDiscounts.selectedVoucherCode }
          : {}),
      };
      const res = await vpsCreate(payload, tenantId);
      if (!res.ok) {
        throw new Error(res.error ?? "VPS từ chối tạo đơn.");
      }
      // Lưu orderId vào danh sách "đơn của thiết bị này" — dùng cho trang
      // "Theo dõi đơn" (OrderList.tsx /track) chỉ hiện đúng đơn đã đặt từ trình
      // duyệt này. Áp dụng cho cả hai luồng.
      try {
        const raw = localStorage.getItem("bbh_my_orders");
        const arr = raw ? JSON.parse(raw) : [];
        const list = Array.isArray(arr) ? arr : [];
        list.push(res.orderId);
        localStorage.setItem("bbh_my_orders", JSON.stringify(list));
      } catch {
        // bỏ qua nếu localStorage không khả dụng
      }
      // Danh sách đơn dùng chung cho trang chính AnaShop (mọi cửa hàng).
      if (currentTenant) {
        recordMyOrder({
          orderId: res.orderId,
          tenantId: currentTenant.tenantId,
          slug: currentTenant.slug,
          tenantName: currentTenant.name,
          amount: payload.items.reduce(
            (s, it) => s + it.price * it.quantity,
            0,
          ),
          createdAt: Date.now(),
        });
      }

      toast.success("Đặt đơn thành công!", {
        description: `Mã đơn: ${res.orderId}`,
      });
      setCart({});
      // Phiếu giảm giá vừa dùng (nếu có) đã bị đánh dấu "đã dùng" ở
      // canister — bỏ chọn để tránh giữ mã phiếu cũ (không còn hợp lệ) cho
      // lần đặt đơn tiếp theo. useCartDiscounts cũng tự bỏ chọn khi danh
      // sách phiếu hợp lệ tải lại và không còn thấy mã này, nhưng chủ động
      // reset ở đây cho tức thời, không cần chờ query tải lại.
      cartDiscounts.setSelectedVoucherCode(null);
      // KHÔNG reset customer về rỗng nữa — hồ sơ khách hàng (tên/SĐT/email)
      // giờ là dữ liệu bền vững từ "Thông tin của bạn" (/profile), không
      // phải form cần xoá sau mỗi lần đặt đơn. Giữ nguyên để khách đặt đơn
      // tiếp theo trong cùng phiên vẫn thấy tóm tắt hồ sơ ngay lập tức.
      setCartOpen(false);
      navigate({ to: "/track/$orderId", params: { orderId: res.orderId } });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Đặt đơn thất bại.";
      toast.error("Đặt đơn thất bại", { description: msg });
    } finally {
      setSubmitting(false);
    }
  }

  const totalAmount = itemsTotal;
  // identityEmail luôn có giá trị (xác thực hay ngầm định) — khuyến mại Hệ
  // 1 áp dụng cho CẢ khách mới, không còn phụ thuộc profileComplete/email
  // xác thực (xem ghi chú trong applyPromotion, backend/mixins/promotion-api.mo).
  const cartDiscounts = useCartDiscounts(itemsTotal, identityEmail);

  // Thanh cố định duy nhất ở đáy (gợi ý gọi thêm + giỏ hàng xếp chồng trong
  // CÙNG một khối) — nằm ngay trên thanh điều hướng đáy (mobile) + vùng an
  // toàn, nên 2 phần không bao giờ chồng lên nhau. Layout đã chừa chỗ cho
  // thanh điều hướng đáy; phần đệm dưới của section khớp chiều cao khối này.
  const showUpsell = upsellItems.length > 0;
  const showCartBar = itemCount > 0;
  const showFixedStack = showUpsell || showCartBar;
  const sectionPadding = !showFixedStack
    ? "pb-8"
    : showUpsell && showCartBar
      ? "pb-[calc(var(--fixed-bar-h)+var(--safe-bottom)+7rem)]"
      : showUpsell
        ? "pb-[calc(var(--safe-bottom)+7.5rem)]"
        : "pb-fixed-bar";

  return (
    <div className="bbh-order-theme bg-background text-foreground">
      <section
        className={`mx-auto w-full max-w-2xl px-4 pt-5 md:px-6 md:pt-8 ${sectionPadding}`}
        data-ocid="create_order.page"
      >
        <header className="mb-4 flex flex-col gap-2.5">
          <PromotionBanner />
          <PromoMarquee />
        </header>

        <div className="flex flex-col gap-6">
          {/* Chọn cửa hàng + sản phẩm — không còn bọc trong khung Card (đúng
              theo bản xem trước đã duyệt: bỏ viền/bóng thừa, để sản phẩm nằm
              thẳng trên nền trang, hiện được nhiều sản phẩm hơn). 1 đường kẻ
              mảnh phân tách nhẹ với phần trên thay cho khung card cũ.
              Hành vi giữ nguyên: menu hiện sẵn ngay từ đầu, không phụ
              thuộc đã chọn cửa hàng hay chưa — chỉ chặn ở bước THÊM SẢN PHẨM
              (xem handleQuantityChange). */}
          <div data-ocid="create_order.menu_card">
            <hr className="mb-5 border-border" />
            <div
              className="mb-4 flex flex-col gap-3"
              data-ocid="create_order.restaurant_card"
            >
              <DeliveryAddressSelector
                verifiedEmail={verifiedEmail}
                guestEmail={guestEmail}
                selectedAddressId={selectedAddress?.id ?? null}
                onSelectAddress={setSelectedAddress}
              />
              <NearestRestaurantDisplay
                restaurantName={orderRestaurant?.name ?? null}
                restaurantAddress={orderRestaurant?.address ?? null}
                isLoading={restaurantsLoading}
                hasNoResult={!restaurantsLoading && !orderRestaurant}
                shippingFee={shipQuote?.shippingFee ?? null}
                estimatedDeliveryMinutes={
                  shipQuote?.estimatedDeliveryMinutes ?? null
                }
                isQuoteLoading={shipQuoteLoading}
                isFavorite={!!favoriteRestaurant}
                nearestIsDifferentFromFavorite={nearestIsDifferentFromFavorite}
                notice={closedNotice}
              />
            </div>
            {menuError ? (
              <StateScreen
                variant="error"
                layout="inline"
                className="surface-card"
                title="Không tải được danh mục sản phẩm"
                description="Vui lòng kiểm tra kết nối mạng rồi thử lại."
                primaryAction={{
                  label: "Thử lại",
                  icon: RefreshCw,
                  onClick: () => void refetchMenu(),
                  ocid: "create_order.menu_retry_button",
                }}
                ocid="create_order.menu_error_state"
              />
            ) : !menuLoading && !menu?.length ? (
              <StateScreen
                variant="empty"
                icon={ShoppingBag}
                layout="inline"
                className="surface-card"
                title="Chưa có sản phẩm trong menu"
                description="Vui lòng chọn cửa hàng khác hoặc quay lại sau."
                ocid="menu_picker.empty_state"
              />
            ) : (
              <MenuPicker
                menu={menu}
                isLoading={menuLoading}
                cart={cart}
                onQuantityChange={handleQuantityChange}
                disabled={submitting}
                groupByCategory
              />
            )}
          </div>
        </div>

        {/* Khối cố định ở đáy: gợi ý gọi thêm (nếu có) + thanh giỏ hàng.
            Mobile: đặt ngay trên thanh điều hướng đáy (Layout.tsx) + vùng an
            toàn; desktop không có thanh điều hướng đáy nên nằm sát đáy. */}
        {showFixedStack && (
          <div
            className="fixed-bar max-md:!bottom-[calc(var(--bottom-nav-h)+var(--safe-bottom))] max-md:!pb-3"
            data-ocid="create_order.fixed_stack"
          >
            <div className="mx-auto flex w-full max-w-2xl flex-col gap-2.5">
              {showUpsell && (
                <div
                  className="animate-fade-rise"
                  data-ocid="create_order.upsell_strip"
                >
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      Gọi thêm cho tròn vị?
                    </span>
                    <button
                      type="button"
                      aria-label="Đóng gợi ý"
                      onClick={() => setUpsellItems([])}
                      className="icon-btn -mr-2 h-8 w-8 text-muted-foreground hover:text-foreground"
                      data-ocid="create_order.upsell_close_button"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                  <div
                    className="flex gap-2 overflow-x-auto pb-0.5"
                    data-ocid="create_order.upsell_scroll"
                  >
                    {upsellItems.map((m) => (
                      <div
                        key={m.itemId}
                        className="flex w-40 shrink-0 items-center gap-2 rounded-lg border border-border bg-background py-1.5 pl-2.5 pr-1.5"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-semibold leading-snug">
                            {m.name}
                          </p>
                          <p className="num text-[11px] text-muted-foreground">
                            {formatVnd(Number(m.price))}
                          </p>
                        </div>
                        <button
                          type="button"
                          aria-label={`Thêm ${m.name}`}
                          onClick={() => {
                            handleQuantityChange(m.itemId, 1);
                            setUpsellItems((prev) =>
                              prev.filter((x) => x.itemId !== m.itemId),
                            );
                          }}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-base font-bold text-accent-foreground transition-smooth focus-ring hover:opacity-90 active:scale-95"
                        >
                          +
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {showCartBar && (
                <button
                  type="button"
                  onClick={() => setCartOpen(true)}
                  className="btn btn-primary h-14 w-full justify-between rounded-lg px-4"
                  data-ocid="create_order.open_cart_button"
                >
                  <span className="flex flex-col items-start leading-tight">
                    <span className="text-xs font-medium opacity-90">
                      {itemCount} sản phẩm
                    </span>
                    <span className="num text-base font-bold">
                      {formatVnd(totalAmount + (shipQuote?.shippingFee ?? 0))}
                    </span>
                  </span>
                  <span className="flex items-center gap-1.5 rounded-full bg-accent px-3 py-1.5 text-sm font-semibold text-accent-foreground">
                    <ShoppingCart className="h-4 w-4" aria-hidden="true" />
                    Xem giỏ hàng
                  </span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Bottom sheet: giỏ hàng + thông tin khách + đặt đơn */}
        <Sheet open={cartOpen} onOpenChange={setCartOpen}>
          <SheetContent
            side="bottom"
            className="bbh-order-theme flex max-h-[92vh] flex-col overflow-y-auto rounded-t-2xl border-border bg-background text-foreground"
            data-ocid="create_order.cart_sheet"
          >
            <SheetHeader>
              <SheetTitle className="font-display text-lg font-bold">
                Giỏ hàng của bạn
              </SheetTitle>
            </SheetHeader>

            <div className="flex flex-col gap-4 pb-4">
              <ul
                className="flex flex-col gap-2"
                data-ocid="create_order.cart_lines"
              >
                {displayCartLines.map((l) => {
                  const isUtensil =
                    !!utensilLine && l.item.itemId === utensilLine.item.itemId;
                  return (
                    <li
                      key={l.item.itemId}
                      className="surface-card flex items-center gap-3 p-3 text-sm"
                    >
                      <CartLineThumbnail item={l.item} />
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-1 font-semibold">
                          {l.item.name}
                        </p>
                        <p className="num text-xs text-muted-foreground">
                          {formatVnd(Number(l.item.price))} × {l.quantity}
                        </p>
                      </div>
                      {isUtensil ? (
                        // Dòng dụng cụ là trạng thái DERIVED — số lượng tự
                        // đồng bộ theo sản phẩm chính, không chỉnh sửa trực tiếp.
                        <span className="badge-lime shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold">
                          Tự động
                        </span>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="h-11 w-11 rounded-full text-base"
                            onClick={() =>
                              handleQuantityChange(l.item.itemId, -1)
                            }
                          >
                            −
                          </Button>
                          <span className="num w-6 text-center font-semibold">
                            {l.quantity}
                          </span>
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="h-11 w-11 rounded-full text-base"
                            onClick={() =>
                              handleQuantityChange(l.item.itemId, 1)
                            }
                          >
                            +
                          </Button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>

              <div>
                <h3 className="section-label mb-2">Thông tin khách hàng</h3>
                {verifiedEmail ? (
                  profileComplete ? (
                    <div
                      className="surface-card flex items-center justify-between gap-3 px-3 py-2.5"
                      data-ocid="create_order.profile_summary"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">
                          {customer.cusName} · {customer.cusPhone}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {customer.receiverEmail}
                        </p>
                      </div>
                      <Link
                        to="/profile"
                        className="btn btn-outline min-h-[36px] shrink-0 px-3 text-xs"
                        data-ocid="create_order.profile_edit_link"
                      >
                        Sửa
                      </Link>
                    </div>
                  ) : (
                    <div
                      className="flex flex-col gap-2 rounded-xl border border-warning/45 bg-warning/15 px-3 py-2.5"
                      data-ocid="create_order.profile_incomplete_notice"
                    >
                      <p className="text-sm text-warning-foreground">
                        Vui lòng hoàn thành "Thông tin của bạn" (họ tên, SĐT)
                        trước khi đặt đơn.
                      </p>
                      <Link
                        to="/profile"
                        className="btn btn-primary min-h-[40px] w-fit px-3 text-xs"
                        data-ocid="create_order.profile_link"
                      >
                        <User className="h-3.5 w-3.5" aria-hidden="true" />
                        Đi tới Thông tin của bạn
                      </Link>
                    </div>
                  )
                ) : (
                  // Khách mới (chưa xác thực email) — điền ngay tại đây,
                  // KHÔNG điều hướng sang trang khác, không nhắc gì về xác
                  // thực email (chỉ có đúng 1 chỗ cho việc đó: mục "Tôi").
                  <div
                    className="surface-card flex flex-col gap-3 p-3"
                    data-ocid="create_order.guest_profile_form"
                  >
                    <div className="flex flex-col gap-1.5">
                      <Label
                        htmlFor="create-order-guest-name"
                        className="text-xs"
                      >
                        Họ tên
                      </Label>
                      <Input
                        id="create-order-guest-name"
                        value={customer.cusName}
                        onChange={(e) =>
                          setCustomer((prev) => ({
                            ...prev,
                            cusName: e.target.value,
                          }))
                        }
                        placeholder="VD: Nguyễn Văn A"
                        className="min-h-[40px]"
                        data-ocid="create_order.guest_name_input"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label
                        htmlFor="create-order-guest-phone"
                        className="text-xs"
                      >
                        Số điện thoại
                      </Label>
                      <Input
                        id="create-order-guest-phone"
                        value={customer.cusPhone}
                        onChange={(e) =>
                          setCustomer((prev) => ({
                            ...prev,
                            cusPhone: e.target.value,
                          }))
                        }
                        placeholder="VD: 0912345678"
                        inputMode="tel"
                        className="min-h-[40px]"
                        data-ocid="create_order.guest_phone_input"
                      />
                    </div>
                  </div>
                )}
              </div>

              <Separator />

              {/* Tổng tiền hàng + chiết khấu (nếu có) — Giai đoạn 3e. Hệ 1
                  chỉ hiện khi ĐANG trong khung giờ (không hiện lúc "sắp
                  tới") và giỏ hàng đã đạt mức nào đó. Đây CHỈ LÀ ƯỚC TÍNH
                  hiển thị — số tiền thật vẫn do canister xác nhận lúc đặt
                  đơn (applyPromotion/applyVoucher), không đổi logic đã có. */}
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">Tổng tiền hàng</span>
                <span className="num">{formatVnd(totalAmount)}</span>
              </div>

              {/* BUG THẬT đã sửa: phí ship Lalamove (shipQuote.shippingFee)
                  trước đây không hiện ở đâu trong giỏ hàng — khách chỉ
                  thấy tiền hàng + khuyến mãi, "Tổng thanh toán" không hề
                  cộng phí ship vào dù đã tính được (hiện đúng ở khối
                  NearestRestaurantDisplay phía trên, nhưng KHÔNG được nối
                  sang đây). Chỉ hiện khi đã có kết quả (không hiện lúc
                  đang tính/chưa xác định — tránh hiện 0đ gây hiểu nhầm
                  miễn phí ship). */}
              {shipQuote && shipQuote.shippingFee > 0 && (
                <div
                  className="flex items-center justify-between text-sm"
                  data-ocid="create_order.shipping_fee_line"
                >
                  <span className="text-muted-foreground">Phí ship</span>
                  <span className="num">
                    {formatVnd(shipQuote.shippingFee)}
                  </span>
                </div>
              )}

              {cartDiscounts.kmDiscount > 0 && (
                <div
                  className="flex items-center justify-between text-sm text-destructive"
                  data-ocid="create_order.km_discount_line"
                >
                  <span>{cartDiscounts.kmLabel || "Khuyến mãi giờ vàng"}</span>
                  <span className="num">
                    -{formatVnd(cartDiscounts.kmDiscount)}
                  </span>
                </div>
              )}

              {cartDiscounts.validVouchers.length > 0 && (
                <div
                  className="flex flex-col gap-1.5"
                  data-ocid="create_order.voucher_selector"
                >
                  <Label
                    htmlFor="create-order-voucher-select"
                    className="text-xs text-muted-foreground"
                  >
                    Phiếu giảm giá
                  </Label>
                  <select
                    id="create-order-voucher-select"
                    value={cartDiscounts.selectedVoucherCode ?? ""}
                    onChange={(e) =>
                      cartDiscounts.setSelectedVoucherCode(
                        e.target.value || null,
                      )
                    }
                    className="h-11 rounded-md border border-input bg-card px-3 text-sm focus-ring"
                    data-ocid="create_order.voucher_select"
                  >
                    <option value="">Không dùng phiếu</option>
                    {cartDiscounts.validVouchers.map((v) => (
                      <option key={v.code} value={v.code}>
                        Giảm {formatVnd(Number(v.value))} (HSD{" "}
                        {formatVoucherDate(v.endDate)})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {cartDiscounts.voucherDiscount > 0 && (
                <div
                  className="flex items-center justify-between text-sm text-destructive"
                  data-ocid="create_order.voucher_discount_line"
                >
                  <span>Phiếu giảm giá</span>
                  <span className="num">
                    -{formatVnd(cartDiscounts.voucherDiscount)}
                  </span>
                </div>
              )}

              <Separator />

              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-sm font-semibold">
                  <Receipt className="h-4 w-4" aria-hidden="true" />
                  Tổng thanh toán
                </span>
                <span className="num text-xl font-bold text-primary">
                  {formatVnd(
                    cartDiscounts.finalTotal + (shipQuote?.shippingFee ?? 0),
                  )}
                </span>
              </div>

              <div className="sticky bottom-0 -mx-6 border-t border-border bg-card px-6 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 shadow-bar">
                {storeClosed && (
                  <p
                    className="mb-2 text-center text-sm font-medium text-destructive"
                    data-ocid="create_order.closed_notice"
                  >
                    Ngoài giờ mở cửa — mở lại sau{" "}
                    <span className="num font-bold">{countdownText}</span>
                  </p>
                )}
                <Button
                  type="button"
                  className="btn btn-primary btn-lg w-full rounded-md"
                  onClick={handleSubmit}
                  disabled={
                    submitting ||
                    storeClosed ||
                    cartLines.length === 0 ||
                    !profileComplete ||
                    // BUG THẬT rất có khả năng là nguyên nhân "không gọi
                    // được tài xế Lalamove" — trước đây nút này KHÔNG chờ
                    // shipQuoteLoading, khách có thể bấm đặt đơn ngay sau
                    // khi thêm sản phẩm đầu tiên, TRƯỚC khi /quote (debounce
                    // 500ms + gọi Lalamove thật) kịp trả về kết quả —
                    // lalamovePickupStopId/lalamoveDropStopId khi đó vẫn
                    // rỗng, VPS không đủ điều kiện tự động gọi tài xế
                    // (routes/create.js chỉ gọi khi có đủ cả 2 giá trị
                    // này — không phải lỗi, chỉ là thiếu dữ liệu do bấm
                    // quá nhanh). Buộc đợi quote xong (thành công hay
                    // thất bại đều được — shipQuoteLoading về false ở cả
                    // 2 trường hợp) trước khi cho đặt đơn.
                    shipQuoteLoading
                  }
                  data-ocid="create_order.submit_button"
                >
                  {submitting ? (
                    <>
                      <Loader2
                        className="h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                      Đang đặt đơn…
                    </>
                  ) : storeClosed ? (
                    <>
                      <Clock className="h-4 w-4" aria-hidden="true" />
                      Ngoài giờ mở cửa
                    </>
                  ) : shipQuoteLoading ? (
                    <>
                      <Loader2
                        className="h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                      Đang tính phí ship…
                    </>
                  ) : (
                    <>
                      <ShoppingCart className="h-4 w-4" aria-hidden="true" />
                      Đặt đơn ·{" "}
                      {formatVnd(
                        cartDiscounts.finalTotal +
                          (shipQuote?.shippingFee ?? 0),
                      )}
                    </>
                  )}
                </Button>
              </div>
            </div>
          </SheetContent>
        </Sheet>
      </section>
    </div>
  );
}
