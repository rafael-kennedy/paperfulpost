from enum import StrEnum

class SignatureRequestOptionsBranding(StrEnum):
    STANDARD = "standard"
    UNBRANDED = "unbranded"

    def __str__(self) -> str:
        return str(self.value)
