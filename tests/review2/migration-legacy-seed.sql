INSERT INTO "User"(id,email,name,role,"updatedAt") VALUES ('u1','a@x.com','A','ADMIN',now()),('u2','c@x.com','C','CUSTOMER',now());
INSERT INTO "Category"(id,name,slug,emoji,"updatedAt") VALUES ('c1','Cat','cat','x',now());
INSERT INTO "Product"(id,name,slug,"categorySlug",unit,mrp,price,"stockQty","lowStockThreshold",emoji,tags,barcode,"itemCode","updatedAt") VALUES
('p1','P1','p1','cat','1kg',200,100,10,5,'x',ARRAY[]::text[],'8901 ','IC1',now()),
('p2','P2','p2','cat','1kg',200,100,-3,5,'x',ARRAY[]::text[],' 8901','IC2',now()),
('p3','P3','p3','cat','1kg',200,100,0,5,'x',ARRAY[]::text[],'',NULL,now()),
('p4','P4','p4','cat','1kg',200,100,5,5,'x',ARRAY[]::text[],'   ',NULL,now()),
('p5','P5','p5','cat','1kg',200,100,5,5,'x',ARRAY[]::text[],NULL,NULL,now());
INSERT INTO "Order"(id,"orderNumber","customerName","customerPhone","addressLine",subtotal,"deliveryFee",total,"updatedAt","paymentMethod","paymentStatus",status) VALUES
('o1','QC-1','F','123','a',200,0,200,now(),'COD','COLLECTED','DELIVERED'),
('o2','QC-2','F','123','a',200,0,200,now(),'COD','PENDING','PLACED');
INSERT INTO "OrderItem"(id,"orderId","productId",name,unit,emoji,price,mrp,quantity,subtotal) VALUES ('i1','o1','p1','P','1kg','x',100,200,2,200),('i2','o2',NULL,'Gone','1kg','x',100,200,1,100);
INSERT INTO "StockMovement"(id,"productId",delta,"beforeQty","afterQty",type,"createdAt") VALUES ('m1','p1',-2,12,10,'SALE_POS',now()),('m2','p1',-1,13,12,'SALE_POS',now()-interval '1 day');
