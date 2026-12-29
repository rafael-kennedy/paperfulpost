from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..models.signature_request_result_type_0_original_release_type_0_status import SignatureRequestResultType0OriginalReleaseType0Status
from typing import cast






T = TypeVar("T", bound="SignatureRequestResultType0OriginalReleaseType0")



@_attrs_define
class SignatureRequestResultType0OriginalReleaseType0:
    """ The release asked for with release_original, if any.

        Attributes:
            id (str):
            status (SignatureRequestResultType0OriginalReleaseType0Status): pending until the account user confirms it in
                the dashboard; confirmed until we mail it; mailed with a tracking number.
            tracking_number (None | str): USPS Priority Mail tracking, once mailed.
     """

    id: str
    status: SignatureRequestResultType0OriginalReleaseType0Status
    tracking_number: None | str
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        id = self.id

        status = self.status.value

        tracking_number: None | str
        tracking_number = self.tracking_number


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "id": id,
            "status": status,
            "tracking_number": tracking_number,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        id = d.pop("id")

        status = SignatureRequestResultType0OriginalReleaseType0Status(d.pop("status"))




        def _parse_tracking_number(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        tracking_number = _parse_tracking_number(d.pop("tracking_number"))


        signature_request_result_type_0_original_release_type_0 = cls(
            id=id,
            status=status,
            tracking_number=tracking_number,
        )


        signature_request_result_type_0_original_release_type_0.additional_properties = d
        return signature_request_result_type_0_original_release_type_0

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
