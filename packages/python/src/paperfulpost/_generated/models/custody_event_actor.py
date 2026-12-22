from enum import StrEnum

class CustodyEventActor(StrEnum):
    ACCOUNT = "account"
    CARRIER = "carrier"
    STAFF = "staff"
    SYSTEM = "system"

    def __str__(self) -> str:
        return str(self.value)
