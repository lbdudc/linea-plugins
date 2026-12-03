/** A product's name: LINEA gives it at the top of some answers and only in the spec (`spec.basicData.name`) in others. */
export const productName = (product) => product?.name ?? product?.spec?.basicData?.name ?? String(product?._id ?? '');
