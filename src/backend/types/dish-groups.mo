import Map "mo:core/Map";

// Nhóm sản phẩm dùng chung toàn nền tảng (mục 6) — admin AnaShop tạo, trang
// chủ dùng để gom sản phẩm của mọi cửa hàng theo nhóm (Phở, Bún, Cơm, Đồ uống…).
// Sản phẩm tự vào nhóm theo từ khoá (khớp tên sản phẩm, rồi tới danh mục của cửa hàng);
// admin có thể gán tay từng sản phẩm khi tự động xếp sai.
module {
  public type DishGroup = {
    groupId : Text;
    name : Text;
    // Từ khoá (có dấu hay không đều được — trình duyệt bỏ dấu khi so).
    keywords : [Text];
    sortOrder : Nat;
    active : Bool;
    updatedAt : Int;
  };

  public type GroupStore = Map.Map<Text, DishGroup>;

  // Gán tay: khoá "tenantId|itemId" → groupId, hoặc "-" = không xếp vào nhóm nào.
  public type AssignmentStore = Map.Map<Text, Text>;

  public let NO_GROUP : Text = "-";

  // Giới hạn (hằng số module — KHÔNG đặt trong mixin vì sẽ thành biến stable).
  public let MAX_GROUPS : Nat = 60;
  public let MAX_KEYWORDS : Nat = 40;
  public let MAX_ASSIGNMENTS : Nat = 20_000;
};
