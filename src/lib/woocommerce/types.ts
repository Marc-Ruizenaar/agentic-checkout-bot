export type WooProductImage = {
  src: string;
};

export type WooProduct = {
  id: number;
  name: string;
  sku: string;
  price: string;
  stock_status: string;
  images: WooProductImage[];
};

export type WooOrderLineItem = {
  product_id: number;
  quantity: number;
};

export type WooAddress = {
  first_name: string;
  last_name: string;
  address_1: string;
  city: string;
  postcode: string;
  country: string;
  email: string;
  phone?: string;
};

export type WooCustomerAddress = {
  first_name?: string;
  last_name?: string;
  address_1?: string;
  city?: string;
  postcode?: string;
  country?: string;
  email?: string;
  phone?: string;
};

export type WooCustomer = {
  id: number;
  email: string;
  first_name: string;
  last_name: string;
  billing: WooCustomerAddress;
  shipping: WooCustomerAddress;
};

export type WordPressUser = {
  id: number;
  name: string;
  slug: string;
};

export type WooOrder = {
  id: number;
  order_key: string;
  status: string;
  total: string;
  line_items: { name: string; quantity: number; total: string }[];
};
