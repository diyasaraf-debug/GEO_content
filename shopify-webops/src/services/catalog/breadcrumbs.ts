import type { Product } from "../../types.ts";

export type BreadcrumbItem = {
  name: string;
  url: string;
  position: number;
  current?: boolean;
};

export function buildBreadcrumbs(product: Product): BreadcrumbItem[] {
  const primaryCollection = product.collections[0] ?? "Catalog";
  return [
    {
      name: "Home",
      url: "/",
      position: 1
    },
    {
      name: primaryCollection,
      url: `/collections/${primaryCollection.toLowerCase()}`,
      position: 2
    },
    {
      name: product.title.value,
      url: `/products/${product.handle}`,
      position: 3,
      current: true
    }
  ];
}
