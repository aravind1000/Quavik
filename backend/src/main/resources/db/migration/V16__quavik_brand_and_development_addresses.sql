-- Rename only the reserved development address namespace. Account IDs, password
-- hashes and every learner-owned learning record remain unchanged. A conflicting
-- destination address intentionally fails the migration instead of merging accounts.
update accounts
set email=replace(lower(email),'@logicrally.local','@quavik.local')
where lower(email) like '%@logicrally.local';

-- Managed public presentation copy can change with the product name. Historical
-- content editions, attempts, billing snapshots and private learner text are evidence
-- and are deliberately not rewritten.
update studio_site_settings set
 brand_name=replace(replace(replace(brand_name,'LogicRally','Quavik'),'logicrally','quavik'),'LOGICRALLY','QUAVIK'),
 tagline=replace(replace(replace(tagline,'LogicRally','Quavik'),'logicrally','quavik'),'LOGICRALLY','QUAVIK'),
 hero_eyebrow=replace(replace(replace(hero_eyebrow,'LogicRally','Quavik'),'logicrally','quavik'),'LOGICRALLY','QUAVIK'),
 hero_headline=replace(replace(replace(hero_headline,'LogicRally','Quavik'),'logicrally','quavik'),'LOGICRALLY','QUAVIK'),
 hero_description=replace(replace(replace(hero_description,'LogicRally','Quavik'),'logicrally','quavik'),'LOGICRALLY','QUAVIK'),
 hero_cta_label=replace(replace(replace(hero_cta_label,'LogicRally','Quavik'),'logicrally','quavik'),'LOGICRALLY','QUAVIK'),
 secondary_cta_label=replace(replace(replace(secondary_cta_label,'LogicRally','Quavik'),'logicrally','quavik'),'LOGICRALLY','QUAVIK'),
 contact_email=replace(contact_email,'@logicrally.local','@quavik.local'),
 footer_text=replace(replace(replace(footer_text,'LogicRally','Quavik'),'logicrally','quavik'),'LOGICRALLY','QUAVIK'),
 version=version+1,
 updated_at=CURRENT_TIMESTAMP
where id='main' and (
 lower(brand_name) like '%logicrally%'
 or lower(tagline) like '%logicrally%' or lower(hero_eyebrow) like '%logicrally%'
 or lower(hero_headline) like '%logicrally%' or lower(hero_description) like '%logicrally%'
 or lower(hero_cta_label) like '%logicrally%' or lower(secondary_cta_label) like '%logicrally%'
 or contact_email like '%@logicrally.local' or lower(footer_text) like '%logicrally%'
);

update studio_site_faqs set
 question=replace(replace(replace(question,'LogicRally','Quavik'),'logicrally','quavik'),'LOGICRALLY','QUAVIK'),
 answer=replace(replace(replace(answer,'LogicRally','Quavik'),'logicrally','quavik'),'LOGICRALLY','QUAVIK')
where lower(question) like '%logicrally%' or lower(answer) like '%logicrally%';

update studio_footer_links set
 label=replace(replace(replace(label,'LogicRally','Quavik'),'logicrally','quavik'),'LOGICRALLY','QUAVIK')
where lower(label) like '%logicrally%';
