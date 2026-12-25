import Map "mo:core/Map";
import Common "common";

// Trang quản lý của đối tác (/quan-ly): cài đặt cửa hàng, sản phẩm hết trong ngày và
// trạng thái làm sản phẩm của đơn. Quyền thao tác theo vai trò thiết bị:
//   - #tenantAdmin = Chủ cửa hàng   (toàn quyền trong cửa hàng)
//   - #cashier     = Nhân viên  (đơn, bán quầy, gạt Còn/Hết, tạm nghỉ)
module {
  public type PartnerSettings = {
    /// Cửa hàng bấm "Tạm nghỉ": khách không đặt được dù đang trong giờ mở cửa.
    paused : Bool;
    /// Gói bán tại quầy (trả phí tháng) — CHỈ admin AnaShop bật/tắt.
    counterPlan : Bool;
    /// Cửa hàng đồng ý tham gia khuyến mại chung của AnaShop.
    joinPlatformPromo : Bool;
    updatedAt : Common.Timestamp;
  };

  public let defaultSettings : PartnerSettings = {
    paused = false;
    counterPlan = false;
    joinPlatformPromo = false;
    updatedAt = 0;
  };

  /// Trạng thái phía khu chuẩn bị của 1 đơn (0 = chưa).
  public type OrderPrep = {
    orderId : Text;
    readyAt : Common.Timestamp; // "Làm xong sản phẩm"
    handedAt : Common.Timestamp; // "Đã đưa cho tài xế / khách"
  };

  public type PrepStage = { #ready; #handed };

  /// Đơn bán tại quầy: dùng tại chỗ hay mang về + ghi chú chuẩn bị hàng.
  public type KitchenNote = {
    orderId : Text;
    dineIn : Bool;
    note : Text;
    at : Common.Timestamp;
  };

  /// Sản phẩm hết hôm nay: restaurantId "" = hết ở mọi cửa hàng.
  public type SoldOutEntry = { itemId : Text; restaurantId : Text };

  public type SettingsStore = Map.Map<Common.TenantId, PartnerSettings>;
  /// key "tenantId|itemId" → ngày (giờ VN, YYYYMMDD) mà sản phẩm được báo hết.
  /// Chỉ có hiệu lực trong đúng ngày đó — sáng hôm sau tự "Còn" lại.
  public type SoldOutStore = Map.Map<Text, Nat>;
  /// key "tenantId|orderId"
  public type PrepStore = Map.Map<Text, OrderPrep>;
  /// key "tenantId|orderId"
  public type KitchenNoteStore = Map.Map<Text, KitchenNote>;
};
