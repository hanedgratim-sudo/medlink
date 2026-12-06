DO $$
DECLARE zl INT; tr INT; mi INT; za INT;
 dz INT; dt INT; dm INT; dza INT; nz INT; nt INT; nm INT;
 p1 UUID; p2 UUID; p3 UUID; p4 UUID; p5 UUID;
 v1 INT; v2 INT; v3 INT; v4 INT; v5 INT; v6 INT; v7 INT; lr INT;
BEGIN
 IF EXISTS (SELECT 1 FROM patients WHERE national_id='119800000001') THEN
  RAISE NOTICE 'Demo data already loaded'; RETURN; END IF;
 SELECT id INTO zl FROM medical_centers WHERE slug='zliten';
 SELECT id INTO tr FROM medical_centers WHERE slug='tripoli';
 SELECT id INTO mi FROM medical_centers WHERE slug='misurata';
 SELECT id INTO za FROM medical_centers WHERE slug='zawia';
 SELECT id INTO dz  FROM users WHERE username='doctor_zliten';
 SELECT id INTO dt  FROM users WHERE username='doctor_tripoli';
 SELECT id INTO dm  FROM users WHERE username='doctor_misurata';
 SELECT id INTO dza FROM users WHERE username='doctor_zawia';
 SELECT id INTO nz  FROM users WHERE username='nurse_zliten';
 SELECT id INTO nt  FROM users WHERE username='nurse_tripoli';
 SELECT id INTO nm  FROM users WHERE username='nurse_misurata';

 INSERT INTO patients(national_id,full_name,birth_date,gender,phone,registered_at_center) VALUES('119800000001','Ahmed Salem Ben Ali','1980-03-12','Male','0910000001',zl) RETURNING id INTO p1;
 INSERT INTO patients(national_id,full_name,birth_date,gender,phone,registered_at_center) VALUES('119900000002','Fatima Omar Al-Mabrouk','1990-07-25','Female','0920000002',tr) RETURNING id INTO p2;
 INSERT INTO patients(national_id,full_name,birth_date,gender,phone,registered_at_center) VALUES('119700000003','Khaled Mohamed Al-Zawi','1970-11-02','Male','0910000003',mi) RETURNING id INTO p3;
 INSERT INTO patients(national_id,full_name,birth_date,gender,phone,registered_at_center) VALUES('120000000004','Salma Youssef Gheriani','2000-01-15','Female','0920000004',za) RETURNING id INTO p4;
 INSERT INTO patients(national_id,full_name,birth_date,gender,phone,registered_at_center) VALUES('120100000005','Omar Hassan Al-Tarhuni','2001-09-30','Male','0910000005',tr) RETURNING id INTO p5;

 -- Visits (all closed, so a new hospital must open a visit or use emergency access)
 INSERT INTO patient_visits(patient_id,center_id,doctor_id,reason,status,created_at) VALUES(p1,zl,dz,'Chest pain and high blood pressure','closed',now()-interval '30 days') RETURNING id INTO v1;
 INSERT INTO patient_visits(patient_id,center_id,doctor_id,reason,status,created_at) VALUES(p1,tr,dt,'Follow-up and second opinion','closed',now()-interval '10 days') RETURNING id INTO v2;
 INSERT INTO patient_visits(patient_id,center_id,doctor_id,reason,status,created_at) VALUES(p2,tr,dt,'Shortness of breath','closed',now()-interval '20 days') RETURNING id INTO v3;
 INSERT INTO patient_visits(patient_id,center_id,doctor_id,reason,status,created_at) VALUES(p2,mi,dm,'Seasonal allergy','closed',now()-interval '5 days') RETURNING id INTO v4;
 INSERT INTO patient_visits(patient_id,center_id,doctor_id,reason,status,created_at) VALUES(p3,mi,dm,'Fatigue and excessive thirst','closed',now()-interval '15 days') RETURNING id INTO v5;
 INSERT INTO patient_visits(patient_id,center_id,doctor_id,reason,status,created_at) VALUES(p3,za,dza,'Diabetes follow-up','closed',now()-interval '3 days') RETURNING id INTO v6;
 INSERT INTO patient_visits(patient_id,center_id,doctor_id,reason,status,created_at) VALUES(p4,za,dza,'Routine check-up','closed',now()-interval '7 days') RETURNING id INTO v7;

 INSERT INTO diagnoses(visit_id,patient_id,doctor_id,icd_code,description,created_at) VALUES
  (v1,p1,dz,'I10','Essential hypertension',now()-interval '30 days'),
  (v2,p1,dt,'R07.9','Chest pain, unspecified: cardiac cause not found',now()-interval '10 days'),
  (v3,p2,dt,'J45.9','Asthma, unspecified',now()-interval '20 days'),
  (v4,p2,dm,'J30.1','Allergic rhinitis due to pollen',now()-interval '5 days'),
  (v5,p3,dm,'E11.9','Type 2 diabetes mellitus',now()-interval '15 days'),
  (v7,p4,dza,'Z00.0','General medical examination, no abnormality',now()-interval '7 days');

 INSERT INTO prescriptions(visit_id,patient_id,doctor_id,drug,dose,duration,created_at) VALUES
  (v1,p1,dz,'Amlodipine','5 mg once daily','30 days',now()-interval '30 days'),
  (v3,p2,dt,'Salbutamol inhaler','2 puffs when needed','30 days',now()-interval '20 days'),
  (v4,p2,dm,'Cetirizine','10 mg once daily','14 days',now()-interval '5 days'),
  (v5,p3,dm,'Metformin','500 mg twice daily','90 days',now()-interval '15 days'),
  (v6,p3,dza,'Metformin','850 mg twice daily (dose increased)','90 days',now()-interval '3 days');

 INSERT INTO lab_requests(visit_id,patient_id,doctor_id,test_name,status,created_at) VALUES(v5,p3,dm,'HbA1c','completed',now()-interval '15 days') RETURNING id INTO lr;
 INSERT INTO lab_results(request_id,patient_id,result,unit,reference_range,performed_at_center,created_at) VALUES(lr,p3,'8.2','%','4.0 - 5.6',mi,now()-interval '14 days');
 INSERT INTO lab_requests(visit_id,patient_id,doctor_id,test_name,status,created_at) VALUES
  (v1,p1,dz,'Lipid profile','requested',now()-interval '30 days'),
  (v2,p1,dt,'ECG','requested',now()-interval '10 days');

 INSERT INTO vital_signs(visit_id,patient_id,nurse_id,bp,pulse,temp,spo2,created_at) VALUES
  (v1,p1,nz,'150/95',88,36.8,97,now()-interval '30 days'),
  (v3,p2,nt,'120/80',96,37.0,92,now()-interval '20 days'),
  (v5,p3,nm,'130/85',80,36.9,98,now()-interval '15 days');

 INSERT INTO medical_notes(visit_id,patient_id,author_id,kind,body,created_at) VALUES
  (v1,p1,dz,'clinical','Patient reports chest tightness on exertion for two weeks. Advised lifestyle changes and started antihypertensive treatment.',now()-interval '30 days'),
  (v2,p1,dt,'clinical','Second opinion requested. Previous Zliten history reviewed. Blood pressure improved on treatment.',now()-interval '10 days'),
  (v5,p3,dm,'clinical','Elevated blood sugar suspected. HbA1c ordered. Diet counselling given.',now()-interval '15 days'),
  (v6,p3,dza,'clinical','Reviewed HbA1c result from Misurata, so the test was not repeated. Metformin dose adjusted.',now()-interval '3 days');
 RAISE NOTICE 'Demo data loaded';
END $$;
