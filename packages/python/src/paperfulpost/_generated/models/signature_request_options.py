from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..models.signature_request_options_branding import SignatureRequestOptionsBranding
from ..models.signature_request_options_delivery import SignatureRequestOptionsDelivery
from ..models.signature_request_options_original import SignatureRequestOptionsOriginal
from typing import cast






T = TypeVar("T", bound="SignatureRequestOptions")



@_attrs_define
class SignatureRequestOptions:
    """ 
        Attributes:
            branding (SignatureRequestOptionsBranding):
            delivery (SignatureRequestOptionsDelivery):
            attestation (bool):
            original (SignatureRequestOptionsOriginal):
            hold_days (int | None):
            scan_retention_days (int):
            keep_envelope_image (bool):
     """

    branding: SignatureRequestOptionsBranding
    delivery: SignatureRequestOptionsDelivery
    attestation: bool
    original: SignatureRequestOptionsOriginal
    hold_days: int | None
    scan_retention_days: int
    keep_envelope_image: bool
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        branding = self.branding.value

        delivery = self.delivery.value

        attestation = self.attestation

        original = self.original.value

        hold_days: int | None
        hold_days = self.hold_days

        scan_retention_days = self.scan_retention_days

        keep_envelope_image = self.keep_envelope_image


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "branding": branding,
            "delivery": delivery,
            "attestation": attestation,
            "original": original,
            "hold_days": hold_days,
            "scan_retention_days": scan_retention_days,
            "keep_envelope_image": keep_envelope_image,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        branding = SignatureRequestOptionsBranding(d.pop("branding"))




        delivery = SignatureRequestOptionsDelivery(d.pop("delivery"))




        attestation = d.pop("attestation")

        original = SignatureRequestOptionsOriginal(d.pop("original"))




        def _parse_hold_days(data: object) -> int | None:
            if data is None:
                return data
            return cast(int | None, data)

        hold_days = _parse_hold_days(d.pop("hold_days"))


        scan_retention_days = d.pop("scan_retention_days")

        keep_envelope_image = d.pop("keep_envelope_image")

        signature_request_options = cls(
            branding=branding,
            delivery=delivery,
            attestation=attestation,
            original=original,
            hold_days=hold_days,
            scan_retention_days=scan_retention_days,
            keep_envelope_image=keep_envelope_image,
        )


        signature_request_options.additional_properties = d
        return signature_request_options

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> Any:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
