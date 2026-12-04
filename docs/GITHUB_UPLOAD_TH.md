# สร้าง GitHub Repository สำหรับชุดส่ง

โฟลเดอร์ `github_ready` มีSource Code, README, โมเดลที่จับคู่กับตัวเตรียมข้อมูล, Notebook, หลักฐานทดลอง และเอกสารฉบับส่ง เตรียมไว้แล้วโดยไม่รวมvenvและชุดข้อมูลดิบขนาดใหญ่

1. เข้าบัญชี GitHub ของผู้ส่ง แล้วเปิด https://github.com/new
2. ตั้งชื่อเช่น `cs461-credit-fraud-review` เลือกการเข้าถึงให้ผู้ตรวจเปิดดูได้ หากใช้Privateให้เพิ่มผู้ตรวจเป็นCollaborator
3. สร้างRepositoryว่าง โดยไม่สร้างREADMEเพิ่ม เพราะชุดนี้มีREADMEแล้ว
4. เลือกอัปโหลดไฟล์ เปิดโฟลเดอร์github_ready แล้วลากไฟล์และโฟลเดอร์ข้างในทั้งหมดเข้าRepository โครงสร้างบนGitHubต้องมีREADME.mdและapp.pyที่ระดับบนสุด
5. Commit changes แล้วเปิดREADMEตรวจลิงก์ในdocs และตรวจว่ามีstatic/assets/evidence/trainingครบ
6. คัดลอกURLRepositoryไปส่งในระบบรายวิชา และเพิ่มURLในหน้าส่งงานหรือสไลด์หน้าท้ายก่อนนำเสนอ

ถ้าต้องใช้Gitจากเครื่อง สามารถทำตามคำสั่งที่GitHubแสดงหลังสร้างRepositoryได้ โดยใช้โฟลเดอร์github_readyเป็นSource รักษาไฟล์.gitignoreไว้

อย่าอัปโหลดvenv, train_transaction.csv หรือไฟล์IEEE ZIP ขนาดใหญ่ ชุดเล็กสำหรับเดโมอยู่ในdemo_filesแล้ว

สถานะปัจจุบัน: **เตรียมโค้ดพร้อมอัปโหลดแล้ว ยังไม่ได้สร้างหรือเผยแพร่Repository**
