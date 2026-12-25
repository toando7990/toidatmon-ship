// Thông tin doanh nghiệp in trên phiếu (phiếu thanh toán, phiếu hoá đơn) —
// của ĐÚNG cửa hàng đang xem. TenantProvider gọi setCurrentCompanyTenant() khi đã
// biết cửa hàng; các hàm in đọc currentCompanyInfo(). Trường nào cửa hàng chưa khai
// báo thì để trống (không in dòng đó) — không bao giờ in thông tin cửa hàng khác.

import type { Tenant } from "@/types";

export interface CompanyInfo {
  name: string;
  taxCode: string;
  address: string;
  phone: string;
}

let current: Tenant | null = null;

export function setCurrentCompanyTenant(tenant: Tenant | null) {
  current = tenant;
}

export function getCompanyInfo(tenant: Tenant | null | undefined): CompanyInfo {
  if (!tenant) {
    return { name: "AnaShop", taxCode: "", address: "", phone: "" };
  }
  return {
    name: tenant.companyName?.trim() || tenant.name?.trim() || "AnaShop",
    taxCode: tenant.taxCode?.trim() ?? "",
    address: tenant.address?.trim() ?? "",
    phone: tenant.phone?.trim() ?? "",
  };
}

/** Thông tin của cửa hàng đang hoạt động trên trang này. */
export function currentCompanyInfo(): CompanyInfo {
  return getCompanyInfo(current);
}
